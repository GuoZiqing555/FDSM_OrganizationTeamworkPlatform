import {BadRequestException} from '@nestjs/common';
import {randomUUID} from 'node:crypto';
import {db,many,one,SqlClient} from './db';
import type {Actor} from './security';
import {taskPreset,component} from './task-catalog';
import {applyProposalOperation,proposalCollectionFingerprint} from './proposals';
import {Suggestion} from './analysis';
import {validateTime} from './task-features';
import {operationFields as fields,operationPayload,fingerprint} from './assistant-contract';
import {normalizeEventFields} from './assistant-plan-quality';
import {featureSettings} from './feature-settings';
import {eventTimeForMode} from './event-dates';
const tableFor=(type:string)=>({project:'projects',event:'events',task:'tasks',asset:'assets',document:'online_documents'} as Record<string,string>)[type];
const titleOf=(v:any)=>v?.name||v?.canonical_name||v?.title||'';
function whitelist(value:any,keys:string[],label:string){if(!value||typeof value!=='object'||Array.isArray(value))throw new BadRequestException(label);const extra=Object.keys(value).filter(k=>!keys.includes(k));if(extra.length)throw new BadRequestException(label+': '+extra.join(', '));}
async function snapshot(type:string,id:string,tx:SqlClient){
 const table=tableFor(type);if(!table)return null;
 const v=await one<any>(`SELECT * FROM ${table} WHERE id=$1`,[id],tx);if(!v)return null;
 if(type==='document'){v.version=v.revision;delete v.state;delete v.share_token;}
 if(type==='asset')v.version=v.current_version_id;
 if(type==='project'){const events=await many<any>('SELECT id,canonical_name FROM events WHERE project_id=$1 AND deleted_at IS NULL ORDER BY sort_order NULLS LAST,created_at',[id],tx);v.event_ids=events.map(e=>e.id);v.event_names=events.map(e=>e.canonical_name);}
 if(type==='document'&&v.task_id){const t=await one<any>('SELECT t.title,e.canonical_name,p.name FROM tasks t JOIN projects p ON p.id=t.project_id LEFT JOIN events e ON e.id=t.event_id WHERE t.id=$1',[v.task_id],tx);v.binding_name=t?[t.name,t.canonical_name,t.title].filter(Boolean).join(' › '):'关联任务不可用';}
 if(type==='event'){
  v.time_spec=eventTimeForMode(v.time_spec,featureSettings().workspace_mode);
  v.agenda=await many('SELECT title,start_time_of_day,notes FROM event_agenda_items WHERE event_id=$1 AND deleted_at IS NULL ORDER BY sequence',[id],tx);
 }
 if(type==='task')v.review_rounds=await many('SELECT status,component_id FROM task_review_rounds WHERE task_id=$1 ORDER BY created_at,id',[id],tx);
 if(type==='task')v.uploads=await many<any>('SELECT a.title,v.version_no,r.component_id FROM task_upload_records r JOIN asset_versions v ON v.id=r.version_id JOIN assets a ON a.id=v.asset_id WHERE r.task_id=$1 ORDER BY v.created_at,v.id',[id],tx);
 return v;
}
const stateNames:Record<string,string>={todo:'待办',in_progress:'正在进行',done:'已完成',not_needed:'暂不考虑',spring:'春季',autumn:'秋季',event:'继承活动',absolute:'指定日期',relative:'相对日期',confirmed:'已确定',tentative:'暂定',unknown:'未定'};
function display(v:any):string{if(v===null||v===undefined||v==='')return '未设置';if(typeof v==='boolean')return v?'是':'否';if(Array.isArray(v))return v.map(display).join('、')||'无';if(typeof v==='object')return Object.entries(v).map(([k,x])=>`${({value:'日期',certainty:'确定程度',date:'日期',time_of_day:'时间',start:'开始',end:'结束',mode:'方式',effective_date:'截止日期',offset_days:'相隔天数',locked:'锁定'} as any)[k]||k}：${display(x)}`).join('；');return stateNames[v]||String(v);}
function presentationValues(v:any){
 const values=new Map<string,any>();if(!v)return values;
 for(const [key,label] of Object.entries({time_spec:'活动时间',location_spec:'活动地点',deadline_spec:'截止日期'}))if(key in v)values.set(label,v[key]);
 for(const [index,c] of (v.workspace?.components||[]).entries()){const prefix=`${c.label}${v.workspace.components.filter((x:any)=>x.label===c.label).length>1?' ('+(index+1)+')':''}`;if(c.time_spec)values.set(`${prefix} · 时间`,c.time_spec);}
 return values;
}
function presentationRows(rows:any[],before:any,after:any){const a=presentationValues(before),b=presentationValues(after);return rows.map(row=>a.has(row.label)||b.has(row.label)?{...row,value_type:row.label==='活动地点'?'location':row.label==='截止日期'?'deadline':'time',before_value:a.get(row.label)??null,after_value:b.get(row.label)??null}:row);}
function editableRows(rows:any[],after:any,op:any){
 if(!after||!/(?:create|update|rename)$/.test(op.kind))return rows;
 const available=fields[op.kind]||[],values=new Map<string,any>();
 const labels:Record<string,string>={name:'项目名称',canonical_name:'活动名称',title:'任务名称',summary:'项目说明',owner_org_unit:'负责部门',semester_year:'学期年份',semester_season:'学期',notes:'文字记录',deadline_spec:'截止日期',time_spec:'活动时间',location_spec:'活动地点'};
 for(const [field,label] of Object.entries(labels))if(available.includes(field)&&field in after)values.set(label,{field,value:after[field]});
 if(available.includes('workspace')){
  values.set('任务状态',{field:'workspace.state',value:after.workspace?.state||'todo'});values.set('负责人',{field:'workspace.assignee_ids',value:after.workspace?.assignee_ids||[]});
  for(const [index,c] of (after.workspace?.components||[]).entries()){
   const prefix=`${c.label}${after.workspace.components.filter((x:any)=>x.label===c.label).length>1?' ('+(index+1)+')':''}`;
   for(const [key,label] of Object.entries({text:'内容',state:'状态',assignee_ids:'负责人',time_spec:'时间'}))if(c[key]!==undefined&&!(key==='time_spec'&&after.event_id&&['date','time'].includes(c.type)))values.set(`${prefix} · ${label}`,{field:`component:${c.id}:${key}`,value:c[key]});
  }
 }
 return rows.map(row=>values.has(row.label)?{...row,edit:{...values.get(row.label),item_id:op.stable_id}}:row);
}
function flatten(v:any,accounts:any[],files:any[]):Map<string,string>{
 const result=new Map<string,string>();if(!v)return result;
 const names=(ids:string[])=>ids?.map(id=>accounts.find(a=>a.id===id)?.display_name||'已移除人员').join('、')||'未关联';
 const labels:Record<string,string>={name:'项目名称',canonical_name:'活动名称',title:'任务名称',summary:'项目说明',owner_org_unit:'负责部门',related_departments:'关联部门',semester_year:'学期年份',semester_season:'学期',completion_override:'结束设置',time_spec:'活动时间',location_spec:'活动地点',name_tentative:'名称暂定',notes:'文字记录',deadline_spec:'截止日期'};
 for(const [key,label] of Object.entries(labels))if(key in v)result.set(label,display(v[key]));
 if(v.workspace){result.set('任务状态',display(v.workspace.state));result.set('负责人',names(v.workspace.assignee_ids||[]));result.set('保密标签',display(v.workspace.allowed_tags||[]));
  for(const [index,c] of (v.workspace.components||[]).entries()){const prefix=`${c.label}${v.workspace.components.filter((x:any)=>x.label===c.label).length>1?' ('+(index+1)+')':''}`;result.set(`${prefix} · 组件类型`,({text:'上传文字',upload:'上传文件',download:'下载资料',check:'待办事项',review:'送审',date:'设置日期',time:'设置时间',datetime:'设置时间'} as any)[c.type]||c.type);
   if(v.workspace.components.length>1&&!['download','review','document'].includes(c.type))result.set(`${prefix} · 状态`,display(c.state));
   if(v.workspace.components.length>1&&!['download','document'].includes(c.type))result.set(`${prefix} · 负责人`,names(c.assignee_ids));
   if(['text','check'].includes(c.type))result.set(`${prefix} · 内容`,display(c.text));
   if(c.time_spec)result.set(`${prefix} · 时间`,display(c.time_spec));
   if(c.asset_ids?.length)result.set(`${prefix} · 参考文件`,c.asset_ids.map((id:string)=>files.find(f=>f.id===id)?.title||id).join(' / '));
   if(c.items?.length)result.set(`${prefix} · 下载说明`,c.items.map((i:any)=>i.note).join('、'));
  }
 }
 if(v.uploads)result.set('上传记录',v.uploads.map((u:any)=>`${u.title}（版本 ${u.version_no}）`).join('\n')||'暂无上传');
 if(v.deleted_at)result.set('可见状态','已移入回收站');
 if(v.event_names)result.set('节点顺序',v.event_names.join(' → ')||'暂无节点');
 if(v.agenda)result.set('活动流程',v.agenda.map((x:any)=>[x.start_time_of_day,x.title,x.notes].filter(Boolean).join(' · ')).join('\n')||'暂无流程');
 if(v.review_rounds)result.set('审核记录',v.review_rounds.map((r:any)=>({pending:'待提交意见',completed:'意见已收齐'} as any)[r.status]||r.status).join(' → ')||'尚未送审');
 if('published' in v)result.set('问卷状态',v.published?'已发布':'未发布 / 已暂停');
 if('kind' in v)result.set('文档类型',({word:'文字文档',sheet:'在线表格',survey:'问卷'} as any)[v.kind]||v.kind);
 if('task_id' in v)result.set('绑定任务',v.binding_name||'独立文档');
 return result;
}
export async function previewPlan(actor:Actor,operations:any[],inspected:Map<string,any>,known:Record<string,Set<string>>,accounts:any[],files:any[],evidence:string){
 const result:Suggestion[]=[],rollback=new Error('PREVIEW_ROLLBACK');
 try{await db.transaction(async tx=>{
  const {workspace_mode}=featureSettings();
  const created=new Map<number,string>(),changedBy=new Map<string,number>();
  for(const [i,op] of operations.entries()){
   if(!Object.hasOwn(fields,op.kind)||typeof op.evidence!=='string'||!op.evidence.trim()||!evidence.includes(op.evidence))throw new BadRequestException('操作缺少有效的原文依据');
   let payload:any;try{payload=structuredClone(operationPayload(op));}catch{throw new BadRequestException('操作参数不是有效 JSON');}
   const type=op.kind==='asset.attach'?'task':op.kind.split('.')[0],isUpdate=op.kind.endsWith('.update'),isDelete=op.kind.endsWith('.delete'),isRestore=op.kind.endsWith('.restore');
   const sourceOperation={...op,stable_id:op.stable_id||randomUUID(),payload_json:JSON.stringify(payload)};
   whitelist(payload,isUpdate?['target_id','target_ref','patch',...(type==='task'?['component_changes']:[])]:isDelete||isRestore?['target_id']:fields[op.kind],'操作参数');
   if(isUpdate)whitelist(payload.patch,fields[op.kind],'修改内容');
   if(op.kind==='event.update'&&payload.patch.time_spec)payload.patch.sync_relative_deadlines=true;
   const deps=new Set<number>();
   for(const key of ['project','event','target','task']){
    if(payload[`${key}_ref`]!==undefined){const n=payload[`${key}_ref`];if(!Number.isInteger(n)||n<1||n>i||!created.has(n)||![`${key==='target'?type:key}.create`,...(key==='target'&&type==='document'?['document.copy']:[])].includes(operations[n-1].kind))throw new BadRequestException('创建对象的依赖关系无效');deps.add(n);}
    if(payload[`${key}_id`]&&key!=='target'&&!known[key]?.has(payload[`${key}_id`]))throw new BadRequestException('所属项目或活动不存在');
   }
   if(payload.insert_before_event_id&&!known.event.has(payload.insert_before_event_id))throw new BadRequestException('插入位置不存在');
   const targetId=payload.target_id||created.get(payload.target_ref);
   const before=targetId?await snapshot(type,targetId,tx):null;
   if(payload.target_id){if(!inspected.has(`${type}:${targetId}`))throw new BadRequestException('修改前需要读取目标详情');if(!before||!!before.deleted_at!==isRestore)throw new BadRequestException('目标已被删除');if(!changedBy.has(`${type}:${targetId}`)&&before.version!==inspected.get(`${type}:${targetId}`).version)throw new BadRequestException('读取后目标已发生变化，请重新提交请求');}
   if(op.kind==='document.publish'&&!['publish','pause'].includes(payload.action))throw new BadRequestException('问卷操作请选择 publish 或 pause');
   let patch=payload.patch||payload;
   if(type==='event'&&(isUpdate||op.kind==='event.create')){
    if(patch.time_spec)patch.time_spec=eventTimeForMode(patch.time_spec,workspace_mode);
    normalizeEventFields(patch);
    if(isUpdate&&patch.time_spec&&before?.time_spec){
     const time={...before.time_spec,...patch.time_spec};
     for(const key of ['date','end_date','time_of_day'])if(patch.time_spec[key])time[key]={...before.time_spec[key],...patch.time_spec[key]};
     if(workspace_mode==='three_level'&&patch.time_spec.date&&!patch.time_spec.end_date&&before.time_spec.end_date?.value===before.time_spec.date?.value)time.end_date={...patch.time_spec.date};
     patch.time_spec=time;normalizeEventFields(patch);
    }
   }
   if(patch.workspace)whitelist(patch.workspace,['state','assignee_ids','allowed_tags'],'任务设置');
   if(patch.deadline_spec)validateTime(patch.deadline_spec);
   if(payload.component_changes){
    if((!before&&op.kind!=='task.create')||!Array.isArray(payload.component_changes)||payload.component_changes.length>100)throw new BadRequestException('子任务修改列表无效');
    let components=structuredClone(before?.workspace?.components||taskPreset(payload.template_key)?.components||[]);
    for(const change of payload.component_changes){
     whitelist(change,['action','id','fields'],'子任务修改');
     if(change.fields)whitelist(change.fields,['type','label','text','state','assignee_ids','asset_ids','time_spec','items'],'子任务字段');
     if(change.action==='add'){const f=change.fields||{};components.push({...component(change.id||(change.id=randomUUID()),f.type,f.label),...f});}
     else {const index=components.findIndex((c:any)=>c.id===change.id);if(index<0)throw new BadRequestException('子任务不存在');
      if((before?.event_id||payload.event_id||payload.event_ref)&&['date','time'].includes(components[index].type)&&change.fields?.time_spec)throw new BadRequestException('日期/具体时间组件绑定所属活动。请读取所属 event，通过 event.update 修改活动时间');
      if(change.action==='remove')components.splice(index,1);else if(change.action==='update')components[index]={...components[index],...change.fields};else throw new BadRequestException('未知子任务操作');}
    }
    sourceOperation.payload_json=JSON.stringify({...JSON.parse(sourceOperation.payload_json),component_changes:payload.component_changes});
    patch.workspace={...patch.workspace,components};delete payload.component_changes;
   }
   const referencedAssets=[...(patch.workspace?.components||[]).flatMap((c:any)=>[...(c.asset_ids||[]),...(c.items||[]).flatMap((x:any)=>x.asset_ids||[])])];
   if(payload.asset_id)referencedAssets.push(payload.asset_id);
   for(const id of new Set(referencedAssets))if(!known.asset.has(String(id)))throw new BadRequestException('引用文件不存在或不可访问');
   if(op.kind==='asset.attach'){
    const file=await one<any>('SELECT current_version_id FROM assets WHERE id=$1 AND deleted_at IS NULL',[payload.asset_id],tx);if(!file)throw new BadRequestException('文件不可用');payload.version_id=payload.version_id||file.current_version_id;
    if(!await one('SELECT id FROM asset_versions WHERE id=$1 AND asset_id=$2',[payload.version_id,payload.asset_id],tx))throw new BadRequestException('File version unavailable');
    const uploads=before?.workspace?.components?.filter((c:any)=>c.type==='upload')||[];
    if(!payload.component_id){if(uploads.length!==1)throw new BadRequestException('请明确要归档到哪个上传子任务');payload.component_id=uploads[0].id;}
   }
   const guards:any[]=[];
   const collectionType=op.kind==='project.reorder'?'project':type==='event'&&before&&!payload.target_ref?'event':null;
   if(collectionType){const collectionId=targetId;payload.collection_guards=[{type:collectionType,id:collectionId,fingerprint:await proposalCollectionFingerprint(collectionType,collectionId,tx)}];}
   if(before&&!['asset','document'].includes(type))guards.push({type,deleted:isRestore,...(payload.target_ref?{ref:payload.target_ref}:{id:targetId}),version:before.version});
   // Preview includes inherited deadline changes caused by editing an event.
   const related=type==='event'&&before&&!payload.target_ref?await many<any>('SELECT * FROM tasks WHERE event_id=$1 AND deleted_at IS NULL',[targetId],tx):[];
   for(const task of related)if(known.task.has(task.id))guards.push({type:'task',id:task.id,version:task.version});
   for(const guard of guards){const dependency=changedBy.get(`${guard.type}:${guard.id||created.get(guard.ref)}`);if(dependency)deps.add(dependency);}
   const item:any={kind:op.kind,payload,target_id:targetId,base_entity_version:before?.version,evidence:['P001']};
   payload.before=before;
   if(before&&['asset','document'].includes(type)){
    const dependency=changedBy.get(`${type}:${targetId}`);if(dependency)deps.add(dependency);
    payload.resource_guards=[{type,...(payload.target_ref?{ref:payload.target_ref}:{id:targetId}),...(dependency?{version:before.version,deleted:!!before.deleted_at}:{fingerprint:fingerprint(await one(`SELECT * FROM ${tableFor(type)} WHERE id=$1`,[targetId],tx))})}];
   }
   const value=await applyProposalOperation(actor,item,created,tx,null,null,true);
   const after=await snapshot(type,value.id,tx);
   const a=flatten(before,accounts,files),b=flatten(after,accounts,files);
   const rows=editableRows(presentationRows([...new Set([...a.keys(),...b.keys()])].filter(k=>a.get(k)!==b.get(k)).map(label=>({label,before:a.get(label)||'未创建',after:b.get(label)||'已移除'})),before,after),after,sourceOperation);
   for(const task of related){if(!known.task.has(task.id))continue;const current=await snapshot('task',task.id,tx);if(current.version!==task.version){changedBy.set(`task:${task.id}`,i+1);for(const [key,v] of flatten(current,accounts,files))if(flatten(task,accounts,files).get(key)!==v&&key!=='上传记录'){const [row]=presentationRows([{label:key,before:flatten(task,accounts,files).get(key)||'未设置',after:v}],task,current);rows.push({...row,label:`${task.title} · ${key}`});}}}
   if(op.kind==='event.create'&&payload.offline_defaults){
    const structure=await many<any>(`SELECT e.canonical_name,t.title FROM events e LEFT JOIN tasks t ON t.event_id=e.id AND t.deleted_at IS NULL WHERE ${type==='project'?'e.project_id':'e.id'}=$1 AND e.deleted_at IS NULL ORDER BY e.sort_order,t.created_at`,[value.id],tx);
    rows.push({label:'活动与任务',before:'未创建',after:structure.map(row=>`${row.canonical_name||'未命名活动'}${row.title?' › '+row.title:''}`).join('\n')||'暂无活动'});
   }
   const projectId=type==='project'?value.id:after?.project_id||before?.project_id;
   const eventId=type==='event'?value.id:after?.event_id||before?.event_id;
   const project=projectId?await snapshot('project',projectId,tx):null,event=eventId?await snapshot('event',eventId,tx):null;
   // Preview-created UUIDs change on every revision. Use creation sequence to keep
   // related operations grouped; existing objects always use their real identity.
   const identity=(entityType:string,id:string)=>{const creation=[...created].find(([seq,value])=>value===id&&/\.(create|copy)$/.test(operations[seq-1]?.kind));return `${entityType}:${creation?`ref:${creation[0]}`:id===value.id&&/\.(create|copy)$/.test(op.kind)?`ref:${i+1}`:id}`;};
   payload.preview={path:[project&&titleOf(project),event&&titleOf(event),['task','document','asset'].includes(type)&&titleOf(after||before)].filter(Boolean),rows,hierarchy:{project:project?{key:identity('project',project.id),name:titleOf(project),semester:project.semester_year?`${String(project.semester_year).slice(-2)}年${project.semester_season==='spring'?'春季':'秋季'}学期`:''}:null,event:event?{key:identity('event',event.id),name:titleOf(event)}:null,target:{key:identity(type,value.id),type,name:titleOf(after||before)}}};
   payload.guard_versions=guards;
   if(before)payload.base_entity_version=before.version;
   payload.before=before;
   payload.operation=sourceOperation;payload.evidence_quote=op.evidence;
   result.push({kind:op.kind,label:`${isDelete?'移除':op.kind.endsWith('.create')?'创建':op.kind==='asset.attach'?'归档文件到':'修改'}：${titleOf(after||before)}`,payload,evidence:['P001'],confidence:1,risk:isDelete||op.kind==='document.publish'?'high':'medium',depends_on:[...deps]});
   created.set(i+1,value.id);changedBy.set(`${type}:${value.id}`,i+1);
  }
  throw rollback;
 });}catch(e){if(e!==rollback)throw e;}
 return result;
}
