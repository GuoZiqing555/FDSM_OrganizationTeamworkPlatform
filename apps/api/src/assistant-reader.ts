import {briefingGroups,localDay,taskDue,activityChanges} from './assistant-briefing';
export {secretaryDigest} from './assistant-briefing';
import {BadRequestException,NotFoundException} from '@nestjs/common';
import {Actor,requireRole} from './security';
import {many,one} from './db';
import {projectDetail,eventDetail,taskDetail,listTasks} from './work';
import {recycleEntries} from './recycle-management';
import {assistantProjects,peopleOptions} from './assistance';
import {assetDetail} from './assets';
import {listAssets} from './asset-access';
import {readAssistantAsset} from './assistant-files';
import {documentList,assistantDocumentDetail} from './online-documents';
import {taskReviews} from './task-review';
import {taskPreset,catalog} from './task-catalog';
import {appointmentRows} from './directory';
import {filterTasks} from './task-features';
import {featureSettings} from './feature-settings';
import {eventForMode} from './event-dates';

export const titleOf=(v:any)=>v?.name||v?.canonical_name||v?.title||v?.display_name||'未命名';
export const compactTemplate=(t:any)=>({...pick(t,['key','name','category','group','description','deadline_mode','warning','portfolio']),components:(t.components||[]).map((c:any)=>pick(c,['id','type','label']))});
export function compactDetail(type:string,d:any):any{
 if(type==='project')return {...pick(d,['id','name','summary','version','semester_year','semester_season','is_ended','owner_org_unit','related_departments','deleted_at']),events:(d.events||[]).map((e:any)=>({...pick(e,['id','canonical_name','time_spec','location_spec','event_type','sort_order']),task_count:(d.tasks||[]).filter((t:any)=>t.event_id===e.id).length})),tasks:(d.tasks||[]).slice(0,100).map((t:any)=>compactDetail('task',t)),task_count:d.tasks?.length||0,truncated:(d.tasks?.length||0)>100};
 if(type==='event')return {...pick(d,['id','project_id','canonical_name','event_type','time_spec','location_spec','version','agenda','staffing','deleted_at']),tasks:(d.tasks||[]).slice(0,100).map((t:any)=>compactDetail('task',t)),task_count:d.tasks?.length||0,truncated:(d.tasks?.length||0)>100};
 if(type==='task')return {...pick(d,['id','project_id','event_id','title','version','deadline_spec','notes','template_key','deleted_at','review_rounds','documents']),workspace:{...d.workspace,components:(d.workspace?.components||[]).map((c:any)=>({...c,text:String(c.text||'').slice(0,4000),text_truncated:String(c.text||'').length>4000}))},uploads:(d.uploads||[]).slice(0,40),uploads_truncated:(d.uploads?.length||0)>40};
 return d;
}
function pick(v:any,keys:string[]){return Object.fromEntries(keys.filter(k=>v[k]!==undefined).map(k=>[k,v[k]]));}
export function assistantResources(actor:Actor,report:(s:string)=>Promise<void>){
 const cache=new Map<string,any[]>(),details=new Map<string,any>(),known:Record<string,Set<string>>=Object.fromEntries(['project','event','task','asset','person','document'].map(t=>[t,new Set<string>()]));
 async function all(type:string):Promise<any[]>{
  if(cache.has(type))return cache.get(type)!;let rows:any[]=[];
  if(type==='project')rows=await assistantProjects();
  else if(type==='event'){
   const projects=await all('project'),{workspace_mode}=featureSettings();
   rows=(await many<any>('SELECT e.* FROM events e JOIN projects p ON p.id=e.project_id WHERE e.deleted_at IS NULL AND p.deleted_at IS NULL ORDER BY e.sort_order,e.created_at'))
    .filter(e=>projects.some(p=>p.id===e.project_id)).map(event=>eventForMode(event,workspace_mode));
  }
  else if(type==='task')rows=await filterTasks(actor,await many<any>('SELECT t.*,p.name AS project_name,e.canonical_name AS event_name FROM tasks t JOIN projects p ON p.id=t.project_id LEFT JOIN events e ON e.id=t.event_id WHERE t.deleted_at IS NULL AND p.deleted_at IS NULL AND (t.event_id IS NULL OR e.deleted_at IS NULL) ORDER BY t.created_at DESC'));
  else if(type==='asset')rows=await listAssets(actor);
  else if(type==='person'){const appointments=await appointmentRows();rows=(await peopleOptions(actor)).map(p=>({...p,appointments:appointments.filter(a=>a.person_id===p.person_id)}));}
  else if(type==='document'){let offset=0;while(true){const page=await documentList(actor,{offset,limit:100});rows.push(...page.items);offset+=page.items.length;if(offset>=page.total||!page.items.length)break;}}
  else if(type==='template')rows=catalog;
  else if(type==='recycle'){requireRole(actor,'admin');rows=await recycleEntries();}
  else throw new BadRequestException('检索类型无效');
  cache.set(type,rows);for(const r of rows)known[type]?.add(r.id);return rows;
 }
 async function search(q:any){
  const type=String(q.type||''),text=String(q.text||'').trim().toLowerCase(),offset=Math.max(0,Math.floor(Number(q.offset)||0));
  if(type==='overview'||type==='activity')return briefing(q,type,text,offset);
  let rows=await all(type);
  if(q.project_id)rows=rows.filter(r=>r.project_id===q.project_id||type==='project'&&r.id===q.project_id);
  if(q.event_id)rows=rows.filter(r=>r.event_id===q.event_id||r.id===q.event_id);
  if(q.mine&&type==='task')rows=rows.filter(r=>r.workspace?.assignee_ids?.includes(actor.id)||r.assignee_account_id===actor.id||r.workspace?.components?.some((c:any)=>c.assignee_ids?.includes(actor.id)));
  if(text)rows=rows.filter(r=>{const haystack=JSON.stringify([titleOf(r),r.project_name,r.event_name,r.key,r.category,r.workspace?.category,taskPreset(r.workspace?.template_key)?.name,r.org_unit,r.identity,r.tags,r.appointments,r.semester_label]).toLowerCase();return text.split(/\s+/).every(word=>haystack.includes(word));});
  const items=rows.slice(offset,offset+30).map(r=>type==='template'?compactTemplate(r):type==='person'?pick(r,['id','person_id','display_name','username','identity','org_unit','tags','appointments']):type==='recycle'?r:{...pick(r,['id','name','canonical_name','title','project_id','project_name','event_id','event_name','kind','semester_label','is_ended','owner_org_unit','time_spec','deadline_spec']),template_key:r.workspace?.template_key,category:r.workspace?.category,state:r.workspace?.state,assignee_ids:r.workspace?.assignee_ids});
  return {type,query:text,items,total:rows.length,offset,next_offset:offset+items.length<rows.length?offset+items.length:null,scope:'当前账号可读取的记录；未列出不代表系统全局不存在'};
 }
 async function briefing(q:any,type:string,text:string,offset:number){
  const projects=await all('project'),events=await all('event');
  let tasks=await all('task');
  const matches=(task:any)=>!text||text.split(/\s+/).every(word=>[task.title,task.project_name,task.event_name].join(' ').toLowerCase().includes(word));
  tasks=tasks.filter(t=>(!q.project_id||t.project_id===q.project_id)&&(!q.event_id||t.event_id===q.event_id)&&matches(t)&&(!q.mine||[t.assignee_account_id,...(t.workspace?.assignee_ids||[]),...(t.workspace?.components||[]).flatMap((c:any)=>c.assignee_ids||[])].includes(actor.id)));
  const validDay=(value:any)=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
  for(const key of ['start','end'])if(q[key]&&!validDay(q[key]))throw new BadRequestException('汇报日期须为有效的 YYYY-MM-DD');
  const start=q.start||(type==='activity'?localDay(new Date(Date.now()-7*86400000)):null),end=q.end||(type==='activity'?localDay():null);
  if(start&&end&&(start>end||Date.parse(end)-Date.parse(start)>366*86400000))throw new BadRequestException('汇报时间范围须在一年以内且结束不早于开始');
  const inRange=(day:string|null)=>!!day&&(!start||day>=start)&&(!end||day<=end);
  const scopedEvents=events.filter(e=>(!q.project_id||e.project_id===q.project_id)&&(!q.event_id||e.id===q.event_id)&&(!text||[e.canonical_name,projects.find(p=>p.id===e.project_id)?.name].join(' ').toLowerCase().includes(text)));
  if(type==='overview'){
   const eventMap=new Map(events.map(e=>[e.id,e]));
   if(start||end)tasks=tasks.filter(t=>inRange(taskDue(t,eventMap.get(t.event_id)))||inRange(eventMap.get(t.event_id)?.time_spec?.date?.value));
   const ids=tasks.map(t=>t.id);
   const ownerIds=[...new Set(tasks.flatMap(t=>[t.assignee_account_id,...(t.workspace?.assignee_ids||[]),...(t.workspace?.components||[]).flatMap((c:any)=>c.assignee_ids||[])].filter(Boolean)))];
   const owners=ownerIds.length?await many<any>('SELECT id,display_name FROM accounts WHERE id=ANY($1::uuid[]) AND deleted_at IS NULL',[ownerIds]):[];
   const reviews=ids.length?await many<any>(`SELECT r.task_id,r.id,r.status,a.display_name,p.decision FROM task_review_rounds r JOIN task_review_recipients p ON p.round_id=r.id JOIN accounts a ON a.id=p.account_id WHERE r.task_id=ANY($1::uuid[]) AND r.status='pending'`,[ids]):[];
   const enriched=tasks.map(t=>({...t,assignee_names:owners.filter(p=>[t.assignee_account_id,...(t.workspace?.assignee_ids||[])].includes(p.id)).map(p=>p.display_name),review_rounds:[...new Set(reviews.filter(r=>r.task_id===t.id).map(r=>r.id))].map(id=>({status:reviews.find(r=>r.id===id)?.status,recipients:reviews.filter(r=>r.id===id)}))}));
   const groups=briefingGroups(projects,scopedEvents.filter(e=>(!q.mine||tasks.some(t=>t.event_id===e.id))&&(!(start||end)||inRange(e.time_spec?.date?.value)||tasks.some(t=>t.event_id===e.id))),enriched,actor.id);
   const items=groups.slice(offset,offset+12).map(g=>({...g,task_count:g.tasks.length,tasks:g.tasks.slice(0,50),truncated:g.tasks.length>50}));
   return {type,start,end,as_of:localDay(),items,total:groups.length,offset,next_offset:offset+items.length<groups.length?offset+items.length:null,scope:'当前可见任务的实时状态；状态由用户自由标记，不能据此断言实际工作已完成。分组内超过50项可用task检索继续读取。'};
  }
  const taskMap=new Map(tasks.map(t=>[t.id,t])),eventMap=new Map(scopedEvents.map(e=>[e.id,e]));
  const projectMap=new Map(projects.filter(p=>(!q.project_id||p.id===q.project_id)&&(!text||p.name.toLowerCase().includes(text))).map(p=>[p.id,p]));
  const rows=await many<any>(`SELECT l.id,l.action,l.entity_id,l.entity_type,l.created_at,l.before_data,l.after_data,a.display_name
   FROM audit_logs l LEFT JOIN accounts a ON a.id=l.actor_id
   WHERE l.created_at >= $1::timestamptz AND l.created_at < $2::timestamptz+interval '1 day'
   AND (($3::boolean=false) OR l.actor_id=$4)
   AND ((l.entity_type='task' AND l.entity_id=ANY($5::uuid[])) OR (l.entity_type='event' AND l.entity_id=ANY($6::uuid[])) OR (l.entity_type='project' AND l.entity_id=ANY($7::uuid[])))
   ORDER BY l.created_at DESC,l.id LIMIT 61 OFFSET $8`,[`${start}T00:00:00+08:00`,`${end}T00:00:00+08:00`,!!q.mine,actor.id,[...taskMap.keys()],[...eventMap.keys()],q.event_id?[]:[...projectMap.keys()],offset]);
  const items=rows.slice(0,60).map(row=>{const target=row.entity_type==='task'?taskMap.get(row.entity_id):row.entity_type==='event'?eventMap.get(row.entity_id):projectMap.get(row.entity_id);return {id:row.id,date:row.created_at,person:row.display_name,action:row.action,target_type:row.entity_type,target_id:row.entity_id,title:titleOf(target),project:target?.project_name||projectMap.get(target?.project_id)?.name,event:target?.event_name,state_before:row.before_data?.workspace?.state,state_after:row.after_data?.workspace?.state,changes:activityChanges(row.before_data,row.after_data)};});
  return {type,start,end,items,offset,next_offset:rows.length>60?offset+60:null,scope:'所选日期内、当前仍可访问项目/活动/任务的操作记录；操作次数不代表工作量，日志缺失不代表没有开展工作。'};
 }
 async function read(type:string,id:string){
  if(!/^[0-9a-f-]{36}$/i.test(id))throw new BadRequestException('对象标识无效');
  if(details.has(`${type}:${id}`))return details.get(`${type}:${id}`);
  let detail:any;
  if(type==='project')detail=await projectDetail(actor,id);
  else if(type==='event')detail=await eventDetail(actor,id);
  else if(type==='task'){detail=await taskDetail(actor,id);detail.review_rounds=await taskReviews(actor,id);detail.documents=(await documentList(actor,{task_id:id,limit:100})).items;}
  else if(type==='asset'){const meta=await assetDetail(actor,id);detail={...await readAssistantAsset(actor,id,report),version:meta.current_version_id,versions:meta.versions,relations:meta.relations};}
  else if(type==='document')detail=await assistantDocumentDetail(actor,id);
  else if(type==='person'){detail=(await all('person')).find(r=>r.id===id);if(!detail)throw new NotFoundException('人员不存在');detail=pick(detail,['id','person_id','display_name','username','identity','org_unit','tags','appointments']);}
  else throw new BadRequestException('读取类型无效');
  known[type]?.add(id);for(const task of detail.tasks||[])known.task.add(task.id);for(const event of detail.events||[])known.event.add(event.id);
  details.set(`${type}:${id}`,detail);
  return detail;
 }
 async function readDeleted(type:string,id:string){requireRole(actor,'admin');const table=({project:'projects',event:'events',task:'tasks',asset:'assets',document:'online_documents'} as any)[type];if(!table)throw new BadRequestException('恢复对象类型无效');const row=await one<any>(`SELECT * FROM ${table} WHERE id=$1 AND deleted_at IS NOT NULL`,[id]);if(!row)throw new NotFoundException('回收站中没有此对象');known[type].add(id);return {...pick(row,['id','title','name','canonical_name','version','revision','deleted_at','project_id','event_id']),version:type==='document'?row.revision:type==='asset'?row.current_version_id:row.version};}
 async function fileMetadata(id:string){const meta=await assetDetail(actor,id);known.asset.add(id);return meta;}
 return {all,search,read,readDeleted,fileMetadata,known,clearDetails:()=>details.clear()};
}
