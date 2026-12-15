import * as Y from 'yjs';
import {BadRequestException,NotFoundException} from '@nestjs/common';
import {Actor} from './security';
import {db,many,one,SqlClient} from './db';
import {assertTaskAccess,filterTasks} from './task-features';
import {taskPreset} from './task-catalog';
import {taskState,taskStatus} from '../../../packages/organization-assembly/catalog.cjs';
import {assertAssetView} from './asset-access';

export const relationKinds=['person','people','task','asset','document','task_deadline','task_state','task_assignees','task_notes'];
const uuid=(v:any)=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export function validRelation(ref:any){return ref&&relationKinds.includes(ref.kind)&&(ref.kind==='people'?Array.isArray(ref.ids)&&ref.ids.length<=100&&ref.ids.every(uuid):uuid(ref.id));}
// Keep only identifiers in shared CRDT state. Resolve names and field values per viewer.
// This also prevents an old label/value cache leaking data after task permissions change.
export function sanitizeSheetReferences(doc:Y.Doc){
 const labels:Record<string,string>={person:'负责人',people:'负责人',task:'关联任务',asset:'关联文件',document:'在线文档',task_deadline:'任务 DDL',task_state:'任务状态',task_assignees:'任务负责人',task_notes:'任务说明'};
 for(const [key,ref] of doc.getMap<any>('relations')){if(!validRelation(ref))continue;const ids=ref.kind==='people'?[...new Set<string>(ref.ids)]:undefined;const clean={kind:ref.kind,id:ids?ids[0]||'':ref.id,...(ids?{ids}:{}),label:labels[ref.kind]};if(JSON.stringify(clean)!==JSON.stringify(ref))doc.getMap('relations').set(key,clean);}
}
export async function resolveBindings(actor:Actor,doc:Y.Doc,tx:SqlClient=db,strict=false,accessDoc?:(id:string)=>Promise<any>){
 const result:Record<string,any>={},cache=new Map<string,Promise<any>>();
 const people=async(ids:string[])=>{const rows=await many<any>('SELECT id,display_name FROM accounts WHERE id=ANY($1::uuid[]) AND deleted_at IS NULL',[ids],tx);return ids.map(id=>rows.find(r=>r.id===id)).filter(Boolean).map(p=>({id:p.id,label:p.display_name}));};
 const resolve=async(ref:any)=>{
  if(!validRelation(ref))throw new BadRequestException('关联单元格无效');if(actor.anonymous&&!['asset','document'].includes(ref.kind))throw new NotFoundException('请登录后查看关联信息');
  if(ref.kind==='person'||ref.kind==='people'){
   const ids=ref.kind==='person'?[ref.id]:[...new Set<string>(ref.ids)],items=await people(ids);
   if(strict&&items.length!==ids.length)throw new BadRequestException('负责人不存在');
   return {...ref,ids,items,label:items.map(p=>p.label).join(' ')||'人员已移除'};
  }
  if(ref.kind==='asset'){await assertAssetView(actor,ref.id,tx);const asset=await one<any>('SELECT title FROM assets WHERE id=$1 AND deleted_at IS NULL',[ref.id],tx);if(!asset)throw new NotFoundException('文件已移除');return {kind:ref.kind,id:ref.id,label:asset.title};}
  if(ref.kind==='document'){if(!accessDoc)throw new NotFoundException();const d=await accessDoc(ref.id);return {kind:ref.kind,id:ref.id,label:d.title,document_kind:d.kind};}
  const task=await assertTaskAccess(actor,ref.id,false,tx),base={kind:ref.kind,id:ref.id,version:task.version,can_edit:!['leader','guest'].includes(actor.role)};
  if(ref.kind==='task')return {...base,label:task.title};
  if(ref.kind==='task_state'){const state=taskStatus(taskState(task));return {...base,label:state.short,value:state.key};}
  if(ref.kind==='task_deadline'){const value=task.deadline_spec||{},date=value.mode==='absolute'?value.date?.value:value.effective_date;return {...base,label:date?`${date}${(value.date?.certainty||value.certainty)==='tentative'?'（暂定）':''}`:'未定',value};}
  if(ref.kind==='task_assignees'){const ids=task.workspace?.assignee_ids??[task.assignee_account_id].filter(Boolean),items=await people(ids);return {...base,ids,items,label:items.map(p=>p.label).join(' ')||'未关联'};}
  return {...base,label:(task.workspace?.components||[]).filter((c:any)=>c.type==='text').map((c:any)=>c.text||'').filter(Boolean).join('\n')};
 };
 for(const [key,ref] of doc.getMap<any>('relations')){
  const cacheKey=JSON.stringify({kind:ref?.kind,id:ref?.id,ids:ref?.ids});
  try{if(!cache.has(cacheKey))cache.set(cacheKey,resolve(ref));result[key]=await cache.get(cacheKey);}
  catch(e){if(strict)throw e;result[key]={kind:ref?.kind,id:ref?.id,label:'已移除或无权访问',unavailable:true};}
 }
 return result;
}
export async function eventSheetSnapshot(actor:Actor,eventId:string,tx:SqlClient=db){
 const event=await one<any>('SELECT e.*,p.name AS project_name FROM events e JOIN projects p ON p.id=e.project_id WHERE e.id=$1 AND e.deleted_at IS NULL AND p.deleted_at IS NULL',[eventId],tx);
 if(!event)throw new NotFoundException('活动不存在');
 const tasks=await filterTasks(actor,await many<any>('SELECT * FROM tasks WHERE event_id=$1 AND deleted_at IS NULL ORDER BY created_at,id',[eventId],tx),tx);
 const doc=new Y.Doc();doc.clientID=1; // deterministic, per-viewer snapshot; never merged into the stored document
 const title=(event.canonical_name||'活动')+' · 在线表格';doc.getMap('meta').set('title',title);doc.getArray('sheetTabs').push(['materials','people']);
 const category=(t:any)=>t.workspace?.category||taskPreset(t.workspace?.template_key)?.category;
 const sections=[{id:'Sheet1',name:'任务表',tasks,headers:['编号','任务','ddl','负责人','总进度'],fields:['task','task_deadline','task_assignees','task_state']},{id:'materials',name:'物料表',tasks:tasks.filter(t=>category(t)==='物料'),headers:['编号','任务','负责人','说明'],fields:['task','task_assignees','task_notes']},{id:'people',name:'人员表',tasks:tasks.filter(t=>category(t)==='人员'),headers:['编号','任务','负责人','说明'],fields:['task','task_assignees','task_notes']}];
 for(const section of sections){const prefix=section.id==='Sheet1'?'':section.id+'|';doc.getMap('sheetNames').set(section.id,section.name);doc.getMap(prefix+'sheet').set('rows',Math.max(2,section.tasks.length+1));doc.getMap(prefix+'sheet').set('columns',section.headers.length);
  section.headers.forEach((label,c)=>{doc.getText('cell:'+prefix+'0:'+c).insert(0,label);doc.getMap('bold').set(prefix+'0:'+c,true);doc.getMap(prefix+'columnWidths').set(String(c),c===0?65:c===3?260:190);});
  section.tasks.forEach((task,i)=>{doc.getText('cell:'+prefix+(i+1)+':0').insert(0,String(i+1));section.fields.forEach((kind,c)=>doc.getMap('relations').set(prefix+(i+1)+':'+(c+1),{kind,id:task.id,label:kind==='task'?task.title:''}));});
 }
 return {doc,event,title};
}
