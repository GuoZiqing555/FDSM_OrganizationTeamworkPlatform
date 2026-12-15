import {inTransaction} from './db';
import {requireFeature} from './feature-settings';
import {BadRequestException,ConflictException,ForbiddenException,NotFoundException} from '@nestjs/common';
import {randomUUID,randomBytes} from 'node:crypto';
import {importDocument} from './document-import';
import * as Y from 'yjs';
import ExcelJS from 'exceljs';
import {db,many,one,SqlClient} from './db';
import {Actor,audit,requireRole} from './security';
import {assertTaskAccess,filterTasks} from './task-features';
import {mediaFile} from './media';
import {fileForDownload} from './assets';
import {assertAssetView} from './asset-access';
import {updateTask} from './work';
import {eventSheetSnapshot,resolveBindings,validRelation,sanitizeSheetReferences} from './sheet-bindings';
import {wordDocument} from './word-export';
import {customResourcePolicy,documentEditPolicy,initialDocumentViewPolicy,normalizePolicy,permissionOptions,policyAllows,requirePolicies,updatePolicies} from './resource-permissions';
import {canAccessOrganizationPermission,organizationPermissionCheck,requireOrganizationPermission} from './organization-permissions';
import {inSharedScope} from './shared-scope';

const uuid=(s:any)=>typeof s==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
const editable=(actor:Actor)=>!['guest','leader'].includes(actor.role);
function write(actor:Actor){requireRole(actor,'admin','teacher','manager','staff');}
function decode(s:any,max=16*1024*1024){if(typeof s!=='string'||s.length>max||s.length%4!==0||/[^A-Za-z0-9+/=]/.test(s)||/=/.test(s.slice(0,-2))||s.endsWith('=')&&s[s.length-2]==='='&&s.length<4)throw new BadRequestException('文档同步数据无效或过大');return new Uint8Array(Buffer.from(s,'base64'));}
const encode=(value:Uint8Array)=>Buffer.from(value).toString('base64');
function load(state:string){const doc=new Y.Doc();Y.applyUpdate(doc,decode(state));return doc;}
async function access(actor:Actor,id:string,edit=false,tx:SqlClient=db,lock=false,managementAccess?:(context:{ownerId:string})=>boolean){
 requireFeature('documents');
 if(!uuid(id))throw new NotFoundException('文档不存在');
 const row=await one<any>(`SELECT * FROM online_documents WHERE id=$1 AND deleted_at IS NULL${lock?' FOR UPDATE':''}`,[id],tx);
 if(!row)throw new NotFoundException('文档不存在');
 if(actor.shared_scope){
  if(!row.task_id&&!row.source_event_id&&!row.source_survey_id)throw new NotFoundException('文档不在共享范围内');
  if(row.source_event_id){
   const event=await one<{project_id:string}>('SELECT project_id FROM events WHERE id=$1 AND deleted_at IS NULL',[row.source_event_id],tx);
   if(!event||!inSharedScope(actor,event.project_id,row.source_event_id))throw new NotFoundException('活动不在共享范围内');
  }
 }
 if(row.source_exam_asset_id)await assertAssetView(actor,row.source_exam_asset_id,tx);
 const context={ownerId:row.created_by};
 const can_manage_permissions=managementAccess?managementAccess(context):await canAccessOrganizationPermission(actor,'document_permissions',tx,context);
 if(!await policyAllows(row.view_policy,actor,false,tx))throw new NotFoundException('文档不存在或无权访问');
 if(edit&&!await policyAllows(row.edit_policy,actor,true,tx))throw new ForbiddenException('没有编辑此文档的权限');
 if(row.source_survey_id){if(actor.anonymous)throw new ForbiddenException('请登录后查看问卷结果');if(edit)throw new ForbiddenException('问卷结果由作答记录自动更新，不能修改原始结果');await access(actor,row.source_survey_id,false,tx,false,managementAccess);}
 if(row.source_event_id){if(actor.anonymous)throw new ForbiddenException('请登录后查看活动表格');if(edit)throw new ForbiddenException('活动表格结构由任务自动生成，不能直接修改');if(!await one('SELECT e.id FROM events e JOIN projects p ON p.id=e.project_id WHERE e.id=$1 AND e.deleted_at IS NULL AND p.deleted_at IS NULL',[row.source_event_id],tx))throw new NotFoundException('活动不存在');}
 if(row.task_id){const task=await assertTaskAccess(actor,row.task_id,false,tx);if(!task.workspace?.components?.some((c:any)=>c.id===row.component_id&&c.type==='document'))throw new NotFoundException('文档所属组件已移除');}
 return {...row,can_manage_permissions};
}
function meta(row:any){const {state,share_token,published_schema,view_policy,edit_policy,source_exam_asset_id,...rest}=row;return {...rest,permissions_restricted:!!source_exam_asset_id||customResourcePolicy(view_policy,edit_policy,true)};}
export async function documentContext(actor:Actor,id:string){const row=await access(actor,id);return {id:row.id,title:row.title,kind:row.kind};}
/** Read-only, permission-filtered representation for system assistants; never exports CRDT state or tokens. */
export async function assistantDocumentDetail(actor:Actor,id:string,tx:SqlClient=db){
 const row=await access(actor,id,false,tx),doc=await viewDocument(actor,row,tx);
 try{
  let content:string,partial=false;
  if(row.kind==='word')content=doc.getXmlFragment('default').toString().replace(/<[^>]+>/g,' ');
  else if(row.kind==='survey')content=JSON.stringify({description:doc.getMap('survey').toJSON(),questions:doc.getArray('questions').toJSON()});
  else{const bindings=await bindingsFor(actor,doc,tx),keys=[...doc.share.keys()].filter(k=>k.startsWith('cell:'));partial=keys.length>1500;content=JSON.stringify({sheet:doc.getMap('sheet').toJSON(),sheets:doc.getArray('sheetTabs').toJSON(),sheet_names:doc.getMap('sheetNames').toJSON(),cells:keys.slice(0,1500).map(key=>({cell:key.slice(5),text:doc.getText(key).toString()})),bindings});}
  return {id:row.id,title:row.title,kind:row.kind,version:row.revision,task_id:row.task_id,component_id:row.component_id,published:row.published,publication:row.publication,source_event_id:row.source_event_id,source_survey_id:row.source_survey_id,text:content.slice(0,20000),truncated:partial||content.length>20000};
 }finally{doc.destroy();}
}
export async function bindDocument(actor:Actor,id:string,body:any,transaction?:SqlClient){
 return inTransaction(transaction,async tx=>{
  const row=await access(actor,id,true,tx,true);
  if(body.task_id){const task=await assertTaskAccess(actor,body.task_id,true,tx);if(!task.workspace?.components?.some((c:any)=>c.id===body.component_id&&c.type==='document'))throw new BadRequestException('请选择目标任务的在线文档组件');}
  await tx.query('UPDATE online_documents SET task_id=$2,component_id=$3,revision=revision+1,updated_at=now() WHERE id=$1',[id,body.task_id||null,body.task_id?body.component_id:null]);
  await audit(tx,actor,'bind_document','online_document',id,{task_id:row.task_id,component_id:row.component_id},{task_id:body.task_id||null,component_id:body.component_id||null});return {id};
 });
}
export async function documentList(actor:Actor,query:any){
 requireFeature('documents');
 const [managementAccess,canDelete]=await Promise.all([
  organizationPermissionCheck(actor,'document_permissions'),organizationPermissionCheck(actor,'document_delete'),
 ]);
 const allRows=await many<any>(`SELECT d.id,d.title,d.kind,d.created_by,d.task_id,d.component_id,d.source_survey_id,d.source_exam_asset_id,d.revision,d.published,d.publication,d.created_at,d.updated_at,d.view_policy,d.edit_policy,a.display_name AS creator_name,t.title AS task_name,t.project_id,t.event_id,p.name AS project_name,e.canonical_name AS event_name,t.workspace,
 (SELECT COUNT(*)::int FROM survey_responses r WHERE r.document_id=d.id) AS response_count
 FROM online_documents d LEFT JOIN accounts a ON a.id=d.created_by LEFT JOIN tasks t ON t.id=d.task_id LEFT JOIN projects p ON p.id=t.project_id LEFT JOIN events e ON e.id=t.event_id
 WHERE d.deleted_at IS NULL AND d.source_event_id IS NULL AND ($1::text IS NULL OR d.task_id::text=$1) AND (d.task_id IS NULL OR (t.deleted_at IS NULL AND p.deleted_at IS NULL AND (t.event_id IS NULL OR e.deleted_at IS NULL))) ORDER BY d.updated_at DESC,d.id`,[query.task_id||null]);
 const rows=[];for(const row of await filterTasks(actor,allRows)){if(row.task_id&&!row.workspace?.components?.some((c:any)=>c.id===row.component_id&&c.type==='document'))continue;try{await access(actor,row.id,false,db,false,managementAccess);rows.push(row);}catch(e){if(e instanceof NotFoundException||e instanceof ForbiddenException)continue;throw e;}}
 const visible=[];
 for(const row of rows){
  if(query.task_id&&query.task_id!==row.task_id||query.component_id&&query.component_id!==row.component_id||query.project&&query.project!==row.project_id||query.event&&query.event!==row.event_id||query.creator&&query.creator!==row.created_by||query.kind&&query.kind!==row.kind||query.search&&!row.title.toLowerCase().includes(String(query.search).toLowerCase()))continue;
  const date=new Date(row.created_at).toISOString().slice(0,10);if(query.from&&date<query.from||query.to&&date>query.to)continue;
  
  const can_manage_permissions=managementAccess({ownerId:row.created_by});
  const can_delete=canDelete({ownerId:row.created_by});
  const {workspace,view_policy,edit_policy,source_exam_asset_id,...item}=row;visible.push({...item,permissions_restricted:!!source_exam_asset_id||customResourcePolicy(view_policy,edit_policy,true),can_edit:!row.source_survey_id&&await policyAllows(row.edit_policy,actor,true,db),can_copy:editable(actor),can_delete,can_manage_permissions});
 }
 const offset=Math.max(0,Number(query.offset)||0),limit=Math.min(100,Math.max(1,Number(query.limit)||30));
 return {items:visible.slice(offset,offset+limit),total:visible.length,filters:{projects:[...new Map(rows.filter(r=>r.project_id).map(r=>[r.project_id,{id:r.project_id,name:r.project_name}])).values()],events:[...new Map(rows.filter(r=>r.event_id).map(r=>[r.event_id,{id:r.event_id,name:[r.project_name,r.event_name].filter((name,index,names)=>name&&names.indexOf(name)===index).join(' ')}])).values()],creators:[...new Map(rows.map(r=>[r.created_by,{id:r.created_by,display_name:r.creator_name||'已注销用户'}])).values()]}};
}
const {documentTypes}=require('../../../packages/organization-assembly/catalog.json');
export async function createDocument(actor:Actor,body:any,transaction?:SqlClient){
 write(actor);if(typeof body.kind!=='string'||!Object.hasOwn(documentTypes,body.kind))throw new BadRequestException('请选择文档类型');
 const title=String(body.title||'未命名文档').trim();if(!title||title.length>120)throw new BadRequestException('标题需为 1 至 120 字');
 return inTransaction(transaction,async tx=>{
  requireFeature('documents');
  if(body.task_id){await tx.query('SELECT id FROM tasks WHERE id=$1 FOR UPDATE',[body.task_id]);const task=await assertTaskAccess(actor,body.task_id,true,tx);if(!task.workspace?.components?.some((c:any)=>c.id===body.component_id&&c.type==='document'))throw new BadRequestException('请选择有效的在线文档组件');}
  const doc=new Y.Doc();doc.getMap('meta').set('title',title);
  if(body.kind==='sheet'){doc.getMap('sheet').set('rows',30);doc.getMap('sheet').set('columns',10);}
  if(body.kind==='survey'){doc.getArray('questions');doc.getMap('survey').set('description','');}
  const id=randomUUID();await tx.query('INSERT INTO online_documents(id,title,kind,created_by,task_id,component_id,state,share_token,view_policy,edit_policy) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[id,title,body.kind,actor.id,body.task_id||null,body.task_id?body.component_id:null,encode(Y.encodeStateAsUpdate(doc)),randomBytes(24).toString('hex'),JSON.stringify(initialDocumentViewPolicy()),JSON.stringify(documentEditPolicy())]);doc.destroy();
  await audit(tx,actor,'create','online_document',id,null,{title,kind:body.kind,task_id:body.task_id||null});return {id};
 });
}
export async function createParsedDocument(actor:Actor,body:any){
 write(actor);if(!uuid(body.asset_id)||!['sheet','word'].includes(body.kind))throw new BadRequestException('实验解析参数不完整');
 if(body.component_id&&!body.task_id||body.task_id&&!uuid(body.task_id)||body.component_id&&!uuid(body.component_id))throw new BadRequestException('任务文档组件参数无效');
 if(body.task_id)await assertTaskAccess(actor,body.task_id,true);
 if(body.version_id&&!uuid(body.version_id))throw new BadRequestException('文件版本无效');
 const version=await one<any>('SELECT v.size_bytes,a.view_policy,a.edit_policy FROM assets a JOIN asset_versions v ON v.asset_id=a.id AND v.id=COALESCE($2::uuid,a.current_version_id) WHERE a.id=$1',[body.asset_id,body.version_id||null]);
 if(Number(version?.size_bytes)>30*1024*1024)throw new BadRequestException('实验解析暂支持 30 MB 以内文件，原文件仍可正常上传与下载');
 const file=await fileForDownload(body.asset_id,actor,body.version_id);
 const doc=await importDocument(file,body.kind),title=file.name.replace(/\.[^.]+$/,'').slice(0,100)+' · 实验解析';
 doc.getMap('meta').set('title',title);
 const id=randomUUID();try{return await db.transaction(async tx=>{
  let componentId=body.component_id||null;
  if(body.task_id){
   await tx.query('SELECT id FROM tasks WHERE id=$1 FOR UPDATE',[body.task_id]);
   const task=await assertTaskAccess(actor,body.task_id,true,tx),components=task.workspace?.components||[];
   if(componentId&&!components.some((c:any)=>c.id===componentId&&c.type==='document'))throw new BadRequestException('请选择有效的在线文档组件');
   if(!componentId){componentId=components.find((c:any)=>c.type==='document')?.id;
    if(!componentId){componentId=randomUUID();await updateTask(actor,body.task_id,{expected_version:task.version,workspace:{...task.workspace,components:[...components,{id:componentId,type:'document',label:'在线文档',state:'todo',assignee_ids:[],asset_ids:[]}]}},tx);}
   }
  }
  const state=encode(Y.encodeStateAsUpdate(doc));if(state.length>16*1024*1024)throw new BadRequestException('解析结果过大，请拆分后重试');
  const sourceExam=await one('SELECT 1 FROM exam_file_scopes WHERE asset_id=$1 LIMIT 1',[body.asset_id],tx);
  if(sourceExam)await assertAssetView(actor,body.asset_id,tx);
  await tx.query('INSERT INTO online_documents(id,title,kind,created_by,task_id,component_id,state,share_token,view_policy,edit_policy,source_exam_asset_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',[id,title,body.kind,actor.id,body.task_id||null,componentId,state,randomBytes(24).toString('hex'),JSON.stringify(normalizePolicy(version?.view_policy,initialDocumentViewPolicy())),JSON.stringify(normalizePolicy(version?.edit_policy,documentEditPolicy())),sourceExam?body.asset_id:null]);
  await audit(tx,actor,'parse_asset_to_document','online_document',id,null,{asset_id:body.asset_id,version_id:body.version_id||null,task_id:body.task_id||null,experimental:true});return {id,experimental:true};
 });}finally{doc.destroy();}
}
export async function renameDocument(actor:Actor,id:string,body:any,transaction?:SqlClient){
 const title=typeof body.title==='string'?body.title.trim():'';if(!title||title.length>120)throw new BadRequestException('标题需为 1 至 120 字');
 return inTransaction(transaction,async tx=>{const row=await access(actor,id,true,tx,true),doc=load(row.state);try{doc.getMap('meta').set('title',title);await tx.query('UPDATE online_documents SET title=$2,state=$3,revision=revision+1,updated_at=now() WHERE id=$1',[id,title,encode(Y.encodeStateAsUpdate(doc))]);await audit(tx,actor,'rename','online_document',id,{title:row.title},{title});return {id,title};}finally{doc.destroy();}});
}
async function viewDocument(actor:Actor|null,row:any,tx:SqlClient=db){if(row.source_event_id){if(!actor)throw new NotFoundException('活动表格需要登录查看');return (await eventSheetSnapshot(actor,row.source_event_id,tx)).doc;}return load(row.state);}
const bindingsFor=(actor:Actor,doc:Y.Doc,tx:SqlClient=db,strict=false)=>resolveBindings(actor,doc,tx,strict,id=>access(actor,id,false,tx));
export async function documentDetail(actor:Actor,id:string){return db.transaction(async tx=>{const row=await access(actor,id,false,tx,true),doc=await viewDocument(actor,row,tx);try{
 if(row.kind==='sheet'&&!row.source_event_id){sanitizeSheetReferences(doc);const state=encode(Y.encodeStateAsUpdate(doc));if(state!==row.state){await tx.query('UPDATE online_documents SET state=$2,revision=revision+1 WHERE id=$1',[id,state]);row.revision++;}}
 return {...meta(row),title:String(doc.getMap('meta').get('title')||row.title),state:encode(Y.encodeStateAsUpdate(doc)),bindings:row.kind==='sheet'?await bindingsFor(actor,doc,tx):{},can_edit:!row.source_survey_id&&!row.source_event_id&&await policyAllows(row.edit_policy,actor,true,tx),can_edit_fields:!actor.anonymous&&editable(actor),anonymous:!!actor.anonymous,can_copy:editable(actor),can_delete:!row.source_event_id&&await canAccessOrganizationPermission(actor,'document_delete',tx,{ownerId:row.created_by}),actor_id:actor.id};
 }finally{doc.destroy();}});}
export async function eventOnlineSheet(actor:Actor,eventId:string){
 if(!uuid(eventId))throw new NotFoundException('活动不存在');
 return db.transaction(async tx=>{await tx.query('SELECT id FROM events WHERE id=$1 FOR UPDATE',[eventId]);const {doc,title}=await eventSheetSnapshot(actor,eventId,tx);doc.destroy();let row=await one<any>('SELECT id FROM online_documents WHERE source_event_id=$1 AND deleted_at IS NULL',[eventId],tx);
  if(!row){const id=randomUUID(),empty=new Y.Doc();await tx.query('INSERT INTO online_documents(id,title,kind,created_by,state,share_token,source_event_id,view_policy,edit_policy) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[id,title,'sheet',actor.id,encode(Y.encodeStateAsUpdate(empty)),randomBytes(24).toString('hex'),eventId,JSON.stringify(initialDocumentViewPolicy()),JSON.stringify(documentEditPolicy())]);empty.destroy();await audit(tx,actor,'create_event_sheet','online_document',id,null,{event_id:eventId});row={id};}return row;
 });
}
export async function exportWord(actor:Actor,id:string){const row=await access(actor,id);if(row.kind!=='word')throw new BadRequestException('文档不是 Word');const doc=load(row.state);try{const file=await wordDocument(doc,row.title);await audit(db,actor,'export_docx','online_document',id);return file;}finally{doc.destroy();}}
export async function syncDocument(actor:Actor,id:string,body:any){
 if(!uuid(body.session_id))throw new BadRequestException('编辑会话无效');
 const update=body.update?decode(body.update):null,vector=body.vector?decode(body.vector,100000):undefined;
 return db.transaction(async tx=>{
  const row=await access(actor,id,!!update,tx,true),doc=await viewDocument(actor,row,tx);
  try{
   if(update){
    try{Y.applyUpdate(doc,update);}catch{throw new BadRequestException('无法合并文档修改');}
    if(row.kind==='sheet'){const before=load(row.state);try{await validateSheetRelations(actor,doc,tx,before);}finally{before.destroy();}}
    const state=encode(Y.encodeStateAsUpdate(doc));if(state.length>16*1024*1024)throw new BadRequestException('文档过大，请减少图片或拆分文档');
    const title=String(doc.getMap('meta').get('title')||'未命名文档').slice(0,120);
    if(state!==row.state){await tx.query('UPDATE online_documents SET state=$2,title=$3,revision=revision+1,updated_at=now() WHERE id=$1',[id,state,title]);await audit(tx,actor,'edit','online_document',id,{revision:row.revision},{revision:row.revision+1,bytes:update.length});}
   }
   await tx.query('DELETE FROM document_presence WHERE document_id=$1 AND seen_at < now()-interval \'45 seconds\'',[id]);
   await tx.query('INSERT INTO document_presence(document_id,session_id,actor_id) VALUES($1,$2,$3) ON CONFLICT(document_id,session_id) DO UPDATE SET actor_id=$3,seen_at=now()',[id,body.session_id,actor.id]);
   const peers=await many<any>("SELECT DISTINCT COALESCE(a.id,p.session_id) AS id,COALESCE(a.display_name,'未登录访客') AS display_name FROM document_presence p LEFT JOIN accounts a ON a.id=p.actor_id WHERE p.document_id=$1",[id],tx);
   let diff;try{diff=Y.encodeStateAsUpdate(doc,vector);}catch{throw new BadRequestException('同步版本无效');}
   return {can_edit:!row.source_survey_id&&!row.source_event_id&&await policyAllows(row.edit_policy,actor,true,tx),permissions_restricted:!!row.source_exam_asset_id||customResourcePolicy(row.view_policy,row.edit_policy,true),update:encode(diff),peers,...(row.source_event_id?{reset_state:encode(Y.encodeStateAsUpdate(doc))}:{}),bindings:row.kind==='sheet'?await bindingsFor(actor,doc,tx):{}};
  }finally{doc.destroy();}
 });
}
export async function leaveDocument(actor:Actor,id:string,body:any){if(uuid(id)&&uuid(body.session_id))await db.query('DELETE FROM document_presence WHERE document_id=$1 AND session_id=$2 AND actor_id IS NOT DISTINCT FROM $3::uuid',[id,body.session_id,actor.id]);return {ok:true};}
export async function shareDocument(actor:Actor,id:string){const row=await access(actor,id);return {path:row.kind==='survey'?`/forms/${row.share_token}`:`/public/documents/${row.share_token}`,published:row.published};}

export async function documentPermissions(actor:Actor,id:string){
 return db.transaction(async tx=>{const row=await access(actor,id,false,tx);return {can_manage:row.can_manage_permissions,view_policy:normalizePolicy(row.view_policy,initialDocumentViewPolicy()),edit_policy:normalizePolicy(row.edit_policy,documentEditPolicy()),options:row.can_manage_permissions?await permissionOptions(tx):{people:[],departments:[],positions:[],tiers:[]}};});
}
export async function updateDocumentPermissions(actor:Actor,id:string,body:any){
 requirePolicies(body);return db.transaction(async tx=>{const row=await access(actor,id,false,tx,true);if(!row.can_manage_permissions)throw new ForbiddenException('没有修改此文档权限的权限');const {view_policy,edit_policy}=updatePolicies(body);await tx.query('UPDATE online_documents SET view_policy=$2,edit_policy=$3,updated_at=now() WHERE id=$1',[id,JSON.stringify(view_policy),JSON.stringify(edit_policy)]);await audit(tx,actor,'permissions','online_document',id,{view_policy:row.view_policy,edit_policy:row.edit_policy},{view_policy,edit_policy});return {view_policy,edit_policy};});
}
export async function publicDocument(actor:Actor,token:string){
 if(!/^[a-f0-9]{48}$/.test(token))throw new NotFoundException('文档链接无效');
 const row=await one<any>('SELECT id FROM online_documents WHERE share_token=$1 AND deleted_at IS NULL',[token]);if(!row)throw new NotFoundException('文档不存在');await access(actor,row.id);return {id:row.id};
}

function surveySchema(doc:Y.Doc){
 const fields=doc.getMap('questionsData');
 const questions=doc.getArray<string>('questions').toArray().map(id=>{const value:any=fields.get(id);return {...(value instanceof Y.Map?value.toJSON():value),id};});
 if(questions.length>100)throw new BadRequestException('问卷最多 100 项');
 const allowed=['heading','description','single','multiple','text'];
 for(const q of questions){
  if(!uuid(q.id)||!allowed.includes(q.type)||typeof q.title!=='string'||!q.title.trim()||q.title.length>2000)throw new BadRequestException('请填写每个题目或说明的内容');
  if(['single','multiple'].includes(q.type)&&(!Array.isArray(q.options)||q.options.length<2||q.options.length>30||q.options.some((o:any)=>typeof o!=='string'||!o.trim()||o.length>500)||new Set(q.options).size!==q.options.length))throw new BadRequestException('选择题需要 2 至 30 个不重复的选项');
 }
 if(!questions.some(q=>['single','multiple','text'].includes(q.type)))throw new BadRequestException('问卷至少需要一个问题');
 return {title:String(doc.getMap('meta').get('title')||'问卷'),description:String(doc.getMap('survey').get('description')||'').slice(0,5000),questions};
}
export async function publishSurvey(actor:Actor,id:string,body:any,transaction?:SqlClient){if(actor.anonymous)throw new ForbiddenException('请登录后发布问卷');return inTransaction(transaction,async tx=>{
 const row=await access(actor,id,true,tx,true);if(row.kind!=='survey')throw new BadRequestException('这不是问卷');
 if(typeof body.published!=='boolean')throw new BadRequestException('发布状态无效');
 if(body.published){const doc=load(row.state);let schema;try{schema=surveySchema(doc);}finally{doc.destroy();}await tx.query('UPDATE online_documents SET published=true,published_schema=$2,publication=publication+CASE WHEN published_schema IS DISTINCT FROM $2::jsonb THEN 1 ELSE 0 END WHERE id=$1',[id,JSON.stringify(schema)]);}
 else await tx.query('UPDATE online_documents SET published=false WHERE id=$1',[id]);
 if(body.published)await refreshResultSheet(await one<any>('SELECT * FROM online_documents WHERE id=$1',[id],tx),tx);
 await audit(tx,actor,body.published?'publish':'pause','online_document',id);return {published:body.published,path:`/forms/${row.share_token}`};
});}
async function publicRow(actor:Actor,token:string,tx:SqlClient=db,lock=false){
 if(!/^[a-f0-9]{48}$/.test(token))throw new NotFoundException('问卷链接无效');
 const row=await one<any>(`SELECT * FROM online_documents WHERE share_token=$1 AND kind='survey' AND deleted_at IS NULL${lock?' FOR UPDATE':''}`,[token],tx);
 if(!row)throw new NotFoundException('问卷不存在');await access(actor,row.id,false,tx);
 if(row.task_id){const task=await one<any>(`SELECT t.workspace FROM tasks t JOIN projects p ON p.id=t.project_id LEFT JOIN events e ON e.id=t.event_id WHERE t.id=$1 AND t.deleted_at IS NULL AND p.deleted_at IS NULL AND (t.event_id IS NULL OR e.deleted_at IS NULL)`,[row.task_id],tx);if(!task?.workspace.components?.some((c:any)=>c.id===row.component_id&&c.type==='document'))throw new NotFoundException('问卷所属任务已移除');}
 if(!row.published||!row.published_schema)throw new ConflictException('问卷尚未发布或已暂停作答');return row;
}
export async function publicSurvey(actor:Actor,token:string){const row=await publicRow(actor,token);return {schema:row.published_schema,publication:row.publication};}
export async function answerSurvey(actor:Actor,token:string,body:any){return db.transaction(async tx=>{
 const row=await publicRow(actor,token,tx,true);
 if(!uuid(body.response_id)||!body.answers||typeof body.answers!=='object'||Array.isArray(body.answers))throw new BadRequestException('作答内容无效');
 if(await one('SELECT id FROM survey_responses WHERE id=$1 AND document_id=$2',[body.response_id,row.id],tx))return {submitted:true};
 if(body.publication!==row.publication)throw new ConflictException('问卷已更新，请刷新后重新确认题目');
 const answers:Record<string,any>={};
 for(const q of row.published_schema.questions){
  if(['heading','description'].includes(q.type))continue;
  const value=body.answers[q.id];const empty=value===undefined||value===null||value===''||Array.isArray(value)&&!value.length;
  if(empty){if(q.required)throw new BadRequestException(`请回答：${q.title}`);continue;}
  if(q.type==='text'){if(typeof value!=='string'||value.length>10000)throw new BadRequestException('简答内容过长');}
  else if(q.type==='single'){if(!q.options.includes(value))throw new BadRequestException('请选择有效选项');}
  else if(!Array.isArray(value)||value.some(v=>!q.options.includes(v))||new Set(value).size!==value.length)throw new BadRequestException('多选答案无效');
  answers[q.id]=value;
 }
 await tx.query('INSERT INTO survey_responses(id,document_id,publication,schema_snapshot,answers) VALUES($1,$2,$3,$4,$5)',[body.response_id,row.id,row.publication,JSON.stringify(row.published_schema),JSON.stringify(answers)]);
 await refreshResultSheet(row,tx);
 return {submitted:true};
});}
export async function surveyResults(actor:Actor,id:string,query:any){if(actor.anonymous)throw new ForbiddenException('请登录后查看问卷结果');
 const row=await access(actor,id);if(row.kind!=='survey')throw new BadRequestException('这不是问卷');
 const counts=await many<any>('SELECT publication,COUNT(*)::int AS count FROM survey_responses WHERE document_id=$1 GROUP BY publication ORDER BY publication DESC',[id]);
 const publication=Number(query.publication)||row.publication,offset=Math.max(0,Number(query.offset)||0);
 const responses=await many<any>('SELECT id,answers,submitted_at FROM survey_responses WHERE document_id=$1 AND publication=$2 ORDER BY submitted_at DESC LIMIT 30 OFFSET $3',[id,publication,offset]);
 const old=publication===row.publication?null:await one<any>('SELECT schema_snapshot FROM survey_responses WHERE document_id=$1 AND publication=$2 LIMIT 1',[id,publication]);
 const choices=await many<any>(`SELECT a.key AS question_id,a.value AS answer,COUNT(*)::int AS count FROM survey_responses r CROSS JOIN LATERAL jsonb_each(r.answers) a WHERE r.document_id=$1 AND r.publication=$2 GROUP BY a.key,a.value`,[id,publication]);
 return {published:row.published,publication,counts,total:counts.reduce((n,r)=>n+r.count,0),schema:old?.schema_snapshot||row.published_schema,choices,responses};
}
export async function documentImage(actor:Actor,id:string,file?:Express.Multer.File,mediaId?:string){
 await access(actor,id,true);
 const source=mediaId?await mediaFile(actor,mediaId):{buffer:file?.buffer,mime:file?.mimetype};
 const b=source.buffer;if(!b||b.length>5*1024*1024)throw new BadRequestException('图片须小于 5 MB');
 const mime=b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))?'image/png':b[0]===255&&b[1]===216?'image/jpeg':b.subarray(0,4).toString()==='RIFF'&&b.subarray(8,12).toString()==='WEBP'?'image/webp':null;
 if(!mime)throw new BadRequestException('请使用 PNG、JPEG 或 WebP 图片');
 await audit(db,actor,'insert_image','online_document',id,null,{bytes:b.length,media_id:mediaId||null});
 return {src:`data:${mime};base64,${b.toString('base64')}`};
}
async function validateSheetRelations(actor:Actor,doc:Y.Doc,tx:SqlClient,before:Y.Doc){
 const changed=new Y.Doc();try{
  for(const [key,relation] of doc.getMap<any>('relations')){
   if(!/^(?:[\w-]{1,80}\|)?\d+:\d+$/.test(key)||!validRelation(relation))throw new BadRequestException('关联单元格无效');
   if(doc.getText('cell:'+key).length)throw new BadRequestException('关联单元格不能同时包含文字，请先清空单元格');
   if(JSON.stringify(before.getMap('relations').get(key))!==JSON.stringify(relation))changed.getMap('relations').set(key,relation);
  }
  const resolved=await bindingsFor(actor,changed,tx,true);
  for(const [key,value] of Object.entries(resolved))doc.getMap('relations').set(key,value);
  sanitizeSheetReferences(doc);
 }finally{changed.destroy();}
}

function setSheetText(doc:Y.Doc,r:number,c:number,value:string){
 const text=doc.getText('cell:'+r+':'+c);if(text.toString()!==value){text.delete(0,text.length);text.insert(0,value);}
}
async function refreshResultSheet(source:any,tx:SqlClient){
 const row=await one<any>('SELECT * FROM online_documents WHERE source_survey_id=$1 AND deleted_at IS NULL FOR UPDATE',[source.id],tx);if(!row)return;
 const doc=load(row.state);
 try{
  const seen=doc.getMap<number>('responseRows'),columns=doc.getMap<number>('questionColumns'),bold=doc.getMap('bold');
  const responses=await many<any>('SELECT * FROM survey_responses WHERE document_id=$1 AND NOT(id=ANY($2::uuid[])) ORDER BY submitted_at,id',[source.id,[...seen.keys()]],tx);
  const questionColumn=(q:any)=>{let c=columns.get(q.id);if(c===undefined){c=columns.size+2;columns.set(q.id,c);}setSheetText(doc,0,c,q.title);bold.set('0:'+c,true);return c;};
  doc.transact(()=>{
   doc.getMap('meta').set('title',source.title+' · 实时结果');setSheetText(doc,0,0,'提交时间');setSheetText(doc,0,1,'问卷版本');bold.set('0:0',true);bold.set('0:1',true);
   for(const response of responses){
    const r=seen.size+1;seen.set(response.id,r);setSheetText(doc,r,0,new Date(response.submitted_at).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}));setSheetText(doc,r,1,String(response.publication));
    for(const q of response.schema_snapshot.questions){if(['heading','description'].includes(q.type))continue;const c=questionColumn(q),answer=response.answers[q.id];setSheetText(doc,r,c,Array.isArray(answer)?answer.join('、'):answer===undefined?'':String(answer));}
   }
   for(const q of source.published_schema?.questions||[])if(!['heading','description'].includes(q.type))questionColumn(q);
   doc.getMap('sheet').set('rows',Math.max(30,seen.size+1));doc.getMap('sheet').set('columns',Math.max(10,columns.size+2));
  });
  const state=encode(Y.encodeStateAsUpdate(doc));if(state!==row.state)await tx.query('UPDATE online_documents SET title=$2,state=$3,revision=revision+1,updated_at=now() WHERE id=$1',[row.id,source.title+' · 实时结果',state]);
 }finally{doc.destroy();}
}
export async function surveyResultSheet(actor:Actor,id:string){
 return db.transaction(async tx=>{
  const source=await access(actor,id,false,tx,true);if(actor.anonymous)throw new ForbiddenException('请登录后查看问卷结果');if(source.kind!=='survey')throw new BadRequestException('这不是问卷');
  let row=await one<any>('SELECT id FROM online_documents WHERE source_survey_id=$1 AND deleted_at IS NULL',[id],tx);
  if(!row){const sheetId=randomUUID(),doc=new Y.Doc();await tx.query('INSERT INTO online_documents(id,title,kind,created_by,task_id,component_id,state,share_token,source_survey_id,view_policy,edit_policy) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',[sheetId,source.title+' · 实时结果','sheet',source.created_by,source.task_id,source.component_id,encode(Y.encodeStateAsUpdate(doc)),randomBytes(24).toString('hex'),id,JSON.stringify(initialDocumentViewPolicy()),JSON.stringify(documentEditPolicy())]);doc.destroy();row={id:sheetId};await audit(tx,actor,'create_result_sheet','online_document',sheetId,null,{source_survey_id:id});}
  await refreshResultSheet(source,tx);return {id:row.id};
 });
}
export async function copyResultSheet(actor:Actor,id:string){
 write(actor);
 return db.transaction(async tx=>{
  const source=await access(actor,id,false,tx,true);
  if(source.kind!=='sheet'||!source.source_survey_id)throw new BadRequestException('请选择问卷的实时结果表格');
  const sourcePermissions=await access(actor,source.source_survey_id,false,tx);
  if(source.task_id)await assertTaskAccess(actor,source.task_id,true,tx);
  const doc=load(source.state),copyId=randomUUID(),title=source.title.slice(0,110)+' · 可编辑副本';
  try{
   doc.getMap('meta').set('title',title);
   doc.getMap('responseRows').clear();doc.getMap('questionColumns').clear();
   if(source.kind==='sheet')sanitizeSheetReferences(doc);
   await tx.query('INSERT INTO online_documents(id,title,kind,created_by,task_id,component_id,state,share_token,view_policy,edit_policy) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[copyId,title,'sheet',actor.id,source.task_id,source.component_id,encode(Y.encodeStateAsUpdate(doc)),randomBytes(24).toString('hex'),JSON.stringify(normalizePolicy(sourcePermissions.view_policy,initialDocumentViewPolicy())),JSON.stringify(normalizePolicy(sourcePermissions.edit_policy,documentEditPolicy()))]);
   await audit(tx,actor,'copy_result_sheet','online_document',copyId,null,{source_document_id:id,source_survey_id:source.source_survey_id,task_id:source.task_id});
   return {id:copyId};
  }finally{doc.destroy();}
 });
}
export async function copyDocument(actor:Actor,id:string,transaction?:SqlClient){
 write(actor);
 return inTransaction(transaction,async tx=>{
  const source=await access(actor,id,false,tx,true);
  const sourcePermissions=source.source_survey_id?await access(actor,source.source_survey_id,false,tx):source;
  if(source.task_id)await assertTaskAccess(actor,source.task_id,true,tx);
  const doc=await viewDocument(actor,source,tx),copyId=randomUUID(),title=source.title.slice(0,110)+' · 副本';
  try{
   doc.getMap('meta').set('title',title);
   doc.getMap('responseRows').clear();doc.getMap('questionColumns').clear();
   await tx.query('INSERT INTO online_documents(id,title,kind,created_by,task_id,component_id,state,share_token,view_policy,edit_policy,source_exam_asset_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',[copyId,title,source.kind,actor.id,source.task_id,source.component_id,encode(Y.encodeStateAsUpdate(doc)),randomBytes(24).toString('hex'),JSON.stringify(normalizePolicy(sourcePermissions.view_policy,initialDocumentViewPolicy())),JSON.stringify(normalizePolicy(sourcePermissions.edit_policy,documentEditPolicy())),source.source_exam_asset_id||null]);
   await audit(tx,actor,'copy','online_document',copyId,null,{source_document_id:id,kind:source.kind,task_id:source.task_id});
   return {id:copyId};
  }finally{doc.destroy();}
 });
}
export async function deleteDocument(actor:Actor,id:string,transaction?:SqlClient){
 return inTransaction(transaction,async tx=>{
  const row=await access(actor,id,false,tx,true);
  await requireOrganizationPermission(actor,'document_delete',tx,{ownerId:row.created_by});
  if(row.source_event_id)throw new ForbiddenException('活动自动生成的表格不能单独移除');
  await tx.query('UPDATE online_documents SET deleted_at=now(),updated_at=now() WHERE id=$1',[id]);
  await audit(tx,actor,'soft_delete','online_document',id,{title:row.title},{deleted:true});
  return {ok:true};
 });
}
export async function restoreDocument(actor:Actor,id:string,transaction?:SqlClient){
 return inTransaction(transaction,async tx=>{
  const row=await one<any>('SELECT * FROM online_documents WHERE id=$1 AND deleted_at IS NOT NULL FOR UPDATE',[id],tx);
  if(!row)throw new NotFoundException('回收站中没有此在线文档');
  await requireOrganizationPermission(actor,'document_delete',tx,{ownerId:row.created_by});
  if(row.task_id){
   const task=await one<any>('SELECT id FROM tasks WHERE id=$1 AND deleted_at IS NULL',[row.task_id],tx);
   if(!task)throw new BadRequestException('关联任务已删除，请先恢复任务');
  }
  await tx.query('UPDATE online_documents SET deleted_at=NULL,updated_at=now() WHERE id=$1',[id]);
  // Validate the full parent chain and permissions inside the transaction.
  // If a task/component/source was removed, restoration must roll back.
  await access(actor,id,false,tx);
  await audit(tx,actor,'restore','online_document',id,{deleted:true},{deleted_at:null});
  return {id,restored:true};
 });
}
export async function exportSheet(actor:Actor,id:string){
 const row=await access(actor,id);if(row.kind!=='sheet')throw new BadRequestException('文档不是表格');
 const doc=await viewDocument(actor,row);try{
  const resolved=await bindingsFor(actor,doc);const wb=new ExcelJS.Workbook();
  const ids=['Sheet1',...new Set(doc.getArray<string>('sheetTabs').toArray().filter(v=>typeof v==='string'&&v!=='Sheet1'))];
  const names=doc.getMap<string>('sheetNames'),sheets=new Map<string,ExcelJS.Worksheet>();
  const usedNames=new Set<string>();
  ids.slice(0,100).forEach((id,i)=>{let base=String(names.get(id)||`Sheet${i+1}`).replace(/[\\/\[\]*?:]/g,' ').replace(/^'+|'+$/g,'').trim().slice(0,31)||`Sheet${i+1}`,name=base,n=2;while(usedNames.has(name.toLowerCase())){const suffix=` (${n++})`;name=base.slice(0,31-suffix.length)+suffix;}usedNames.add(name.toLowerCase());const sheet=wb.addWorksheet(name);sheet.properties.defaultColWidth=20;sheets.set(id,sheet);});
  const tabOf=(key:string)=>key.includes('|')?key.slice(0,key.indexOf('|')):'Sheet1';
  const point=(value:string)=>value.split('|').at(-1)!.split(':').map(Number);
  const getSheet=(key:string)=>sheets.get(tabOf(key))||sheets.get('Sheet1')!;
  const writeCell=(key:string,value:string)=>{const [r,c]=point(key);if(!Number.isInteger(r)||!Number.isInteger(c)||r<0||c<0||r>=1048576||c>=16384)return;const cell=getSheet(key).getCell(r+1,c+1);cell.value=value.slice(0,32767);cell.alignment={wrapText:true,vertical:'top'};cell.font={bold:doc.getMap('bold').get(key)===true};return cell;};
  doc.getMap<any>('cells').forEach((value,key)=>{if(/(?:^|\|)\d+:\d+$/.test(key))writeCell(key,value instanceof Y.Text?value.toString():typeof value==='string'?value:'');});
  doc.share.forEach((value,key)=>{if(!/^cell:(?:[^:|]+\|)?\d+:\d+$/.test(key))return;const k=key.slice(5);writeCell(k,doc.getText(key).toString());});
  doc.getMap<any>('relations').forEach((relation,key)=>{const cell=writeCell(key,String(resolved[key]?.label||''));if(cell)cell.font={bold:doc.getMap('bold').get(key)===true};});
  doc.getMap<number>('fontSizes').forEach((size,key)=>{const [r,c]=point(key);if(r>=1048576||c>=16384)return;const cell=getSheet(key).getCell(r+1,c+1);cell.font={...cell.font,size:Math.max(10,Math.min(32,Number(size)||13))};});
  for(const [tab,sheet] of sheets){const prefix=tab==='Sheet1'?'':tab+'|';
   doc.getMap<number>(prefix+'columnWidths').forEach((width,key)=>{const c=Number(key);if(Number.isInteger(c)&&c>=0&&c<16384)sheet.getColumn(c+1).width=Math.max(3,(Number(width)-5)/7);});
   doc.getMap<number>(prefix+'rowHeights').forEach((height,key)=>{const r=Number(key);if(Number.isInteger(r)&&r>=0&&r<1048576)sheet.getRow(r+1).height=Math.max(24,Number(height)*.75);});
  }
  doc.getMap<string>('alignments').forEach((alignment,key)=>{if(!/(?:^|\|)\d+:\d+$/.test(key)||!['left','center','right'].includes(alignment))return;const [r,c]=point(key);if(r>=1048576||c>=16384)return;const cell=getSheet(key).getCell(r+1,c+1);cell.alignment={...cell.alignment,wrapText:true,vertical:'top',horizontal:alignment as 'left'|'center'|'right'};});
  doc.getMap<string>('verticalAlignments').forEach((alignment,key)=>{if(!/(?:^|\|)\d+:\d+$/.test(key)||!['top','middle','bottom'].includes(alignment))return;const [r,c]=point(key);if(r>=1048576||c>=16384)return;const cell=getSheet(key).getCell(r+1,c+1);cell.alignment={...cell.alignment,wrapText:true,vertical:alignment as 'top'|'middle'|'bottom'};});
  await audit(db,actor,'export_xlsx','online_document',id);return {name:row.title+'.xlsx',buffer:await wb.xlsx.writeBuffer()};
 }finally{doc.destroy();}
}
