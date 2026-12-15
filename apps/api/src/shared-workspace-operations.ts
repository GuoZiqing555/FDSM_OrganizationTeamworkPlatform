import {BadRequestException,ConflictException,ForbiddenException,NotFoundException,PayloadTooLargeException} from '@nestjs/common';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {db,many,one,type SqlClient} from './db';
import type {Actor} from './security';
import {peopleOptions} from './assistance';
import {assignmentCsv,exportProject} from './project-export';
import {taskDetail,softDelete} from './work';
import {storeFile} from './assets';
import {assertAssetView, filterVisibleAssets} from './asset-access';
import {indexMedia,mediaFile,mediaList,mediaThumbnail,removeMediaEntry,restoreMediaEntry} from './media';
import {checkOrganizationQuota,uploadPolicy} from './storage-management';
import {config} from './config';
import {readObjectPart} from './storage';
import {sharedAssetLinks} from './shared-scope';
import {addCardMessage,cardMessages,cardReminders,sendCardReminder} from './task-card-activity';
import {actOnTaskReview,submitTaskReview,taskReviews,withdrawTaskReview} from './task-review';
import * as documents from './online-documents';
import sharp from 'sharp';
import {projectSummary,projectTimeline} from './project-pages';

type Scope={project:string;event:string|null;grant:string};
type Transfer={id:string;task_id:string;component_id:string|null;asset_name:string;total:string;received:string;state:string;result:any};
const uuid=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
const staging=(id:string)=>path.join(config.dataDir,'incoming','shared-'+id+'.part');
const partSize=512*1024;
const exportsInProgress=new Map<string,{owner:string;grant:string;size:number;name:string}>();

async function downloadable(actor:Actor,scope:Scope,content:Buffer,name:string){
 if(content.length<=partSize)return {name,data:content.toString('base64')};
 const id=randomUUID();
 await fs.mkdir(path.dirname(staging(id)),{recursive:true});
 await fs.writeFile(staging(id),content,{flag:'wx',mode:0o600});
 exportsInProgress.set(id,{owner:actor.id,grant:scope.grant,size:content.length,name});
 const timeout=setTimeout(()=>{exportsInProgress.delete(id);void fs.rm(staging(id),{force:true}).catch(()=>{});},15*60_000);
 timeout.unref();
 return {name,id,total:content.length};
}

async function taskInScope(scope:Scope,id:unknown,tx:SqlClient=db,lock=false){
 if(!uuid(id))throw new NotFoundException('任务不在共享范围内');
 const task=await one<{id:string;workspace:any}>(`SELECT t.id,t.workspace FROM tasks t JOIN projects p ON p.id=t.project_id
  LEFT JOIN events e ON e.id=t.event_id WHERE t.id=$1 AND t.project_id=$2 AND ($3::uuid IS NULL OR t.event_id=$3)
   AND t.deleted_at IS NULL AND p.deleted_at IS NULL AND (t.event_id IS NULL OR e.deleted_at IS NULL)${lock?' FOR UPDATE OF t':''}`,
 [id,scope.project,scope.event],tx);
 if(!task)throw new NotFoundException('任务不在共享范围内');
 return task;
}

export async function scopeAssets(actor:Actor,project:string,event:string|null,tx:SqlClient=db){
 const rows=await many<any>(`SELECT a.id,a.title,a.current_version_id AS version_id,a.created_by,a.view_policy,a.edit_policy
  FROM assets a JOIN (${sharedAssetLinks}) r ON r.asset_id=a.id WHERE a.deleted_at IS NULL ORDER BY a.title,a.id`,[project,event],tx);
 const files=await filterVisibleAssets(actor,rows,tx);
 if(!files.length)return [];
 const links=await many<any>(`SELECT r.asset_id,t.id AS task_id,t.title AS task_name,t.event_id,e.canonical_name AS event_name,
   t.project_id,p.name AS project_name FROM asset_task_relations r JOIN tasks t ON t.id=r.task_id
   JOIN projects p ON p.id=t.project_id LEFT JOIN events e ON e.id=t.event_id
   WHERE t.project_id=$1 AND ($2::uuid IS NULL OR t.event_id=$2) AND r.asset_id=ANY($3::uuid[])
    AND t.deleted_at IS NULL AND (e.id IS NULL OR e.deleted_at IS NULL)`,[project,event,files.map(row=>row.id)],tx);
 const paths=new Map<string,any[]>();
 for(const link of links)paths.set(link.asset_id,[...(paths.get(link.asset_id)??[]),link]);
 return files.map(({id,title,version_id})=>({id,title,version_id,paths:paths.get(id)??[]}));
}

async function documentInScope(scope:Scope,id:unknown){
 if(!uuid(id))throw new NotFoundException('文档不在共享范围内');
 const row=await one<any>('SELECT id,task_id,source_event_id,source_survey_id FROM online_documents WHERE id=$1 AND deleted_at IS NULL',[id]);
 if(!row)throw new NotFoundException('文档不在共享范围内');
 if(row.task_id)await taskInScope(scope,row.task_id);
 else if(row.source_event_id)await eventInScope(scope,row.source_event_id);
 else if(row.source_survey_id&&row.source_survey_id!==id)await documentInScope(scope,row.source_survey_id);
 else throw new NotFoundException('文档不在共享范围内');
 return row.id as string;
}

async function eventInScope(scope:Scope,id:unknown,tx:SqlClient=db){
 if(!uuid(id)||scope.event&&scope.event!==id||!await one('SELECT id FROM events WHERE id=$1 AND project_id=$2 AND deleted_at IS NULL',[id,scope.project],tx))
  throw new NotFoundException('活动不在共享范围内');
 return id;
}

async function startTransfer(actor:Actor,scope:Scope,operation:any){
 const task=await taskInScope(scope,operation.task_id);
 const name=typeof operation.name==='string'?operation.name.trim():'',bytes=Number(operation.total);
 const {max_upload_bytes}=await uploadPolicy();
 if(!name||name.length>255||/[\x00-\x1f]/.test(name)||!Number.isSafeInteger(bytes)||bytes<=0)throw new BadRequestException('请选择有效的文件');
 if(bytes>max_upload_bytes)throw new PayloadTooLargeException('文件超过源组织的上传上限');
 const component=task.workspace.components?.find((row:any)=>row.id===operation.component_id);
 if(operation.component_id==null&&operation.document_id){
  const id=await documentInScope(scope,operation.document_id);
  const doc=await documents.documentDetail(actor,id);
  if(doc.task_id!==task.id||doc.kind!=='sheet'||!doc.can_edit)throw new ForbiddenException('该表格不可嵌入本地文件');
 }else if(!component||!['upload','download'].includes(component.type))throw new BadRequestException('请先保存文件组件');
 const id=randomUUID();
 const expired=await db.transaction(async tx=>{
  await tx.query('LOCK TABLE shared_file_transfers IN SHARE ROW EXCLUSIVE MODE');
  const removed=await many<{id:string}>(`DELETE FROM shared_file_transfers WHERE expires_at<now() RETURNING id`,[],tx);
  const reserved=await one<{bytes:string;count:number}>(`SELECT COALESCE(sum(total),0)::text AS bytes,
   count(*) FILTER(WHERE actor_id=$1)::int AS count FROM shared_file_transfers WHERE state IN ('uploading','finishing')`,[actor.id],tx);
  if((reserved?.count??0)>=6)throw new ConflictException('请先完成或取消已有的上传');
  await checkOrganizationQuota(tx,Number(reserved?.bytes||0)+bytes);
  await tx.query(`INSERT INTO shared_file_transfers(id,grant_id,actor_id,task_id,component_id,asset_name,total,expires_at)
   VALUES($1,$2,$3,$4,$5,$6,$7,now()+interval '1 hour')`,[id,scope.grant,actor.id,task.id,component?.id??null,name,bytes]);
  return removed;
 });
 for(const old of expired)await fs.rm(staging(old.id),{force:true}).catch(()=>{});
 return {id,part_size:partSize};
}

async function transfer(actor:Actor,scope:Scope,operation:any){
 if(!uuid(operation.id))throw new NotFoundException('上传不存在');
 const id=operation.id;
 const select=`SELECT * FROM shared_file_transfers WHERE id=$1 AND grant_id=$2 AND actor_id=$3 AND expires_at>now()`;
 const params=[id,scope.grant,actor.id];
 if(operation.kind==='upload_part')return db.transaction(async tx=>{
  const row=await one<Transfer>(select+' FOR UPDATE',params,tx);
  if(!row||row.state!=='uploading')throw new NotFoundException('上传已失效');
  await taskInScope(scope,row.task_id,tx);
  const offset=Number(operation.offset),encoded=operation.data,received=Number(row.received);
  if(typeof encoded!=='string'||encoded.length>Math.ceil(partSize/3)*4||!(/^[A-Za-z0-9+/]+={0,2}$/.test(encoded))||
   !Number.isSafeInteger(offset)||offset<0||offset>received)throw new BadRequestException('文件分段无效');
  if(offset<received)return {received};
  const bytes=Buffer.from(encoded,'base64');
  if(!bytes.length||received+bytes.length>Number(row.total))throw new BadRequestException('文件分段超出声明大小');
  const file=staging(id);
  await fs.mkdir(path.dirname(file),{recursive:true});
  // Discard a partial write left by a failed transaction before repeating its offset.
  if(!received)await fs.writeFile(file,bytes,{mode:0o600});
  else{
   const size=(await fs.stat(file)).size;
   if(size<received)throw new ConflictException('上传文件已损坏，请重新上传');
   if(size!==received)await fs.truncate(file,received);
   await fs.appendFile(file,bytes);
  }
  await tx.query(`UPDATE shared_file_transfers SET received=$2,expires_at=now()+interval '1 hour' WHERE id=$1`,[id,received+bytes.length]);
  return {received:received+bytes.length};
 });
 if(operation.kind==='upload_status'){
  const row=await one<Transfer>(select,params);
  if(!row)throw new NotFoundException('上传已失效');
  await taskInScope(scope,row.task_id);
  return {state:row.state,result:row.result,received:Number(row.received)};
 }
 if(operation.kind==='upload_cancel'){
  const row=await one(`DELETE FROM shared_file_transfers WHERE id=$1 AND grant_id=$2 AND actor_id=$3 AND state='uploading' RETURNING id`,params);
  if(row)await fs.rm(staging(id),{force:true});
  return {cancelled:!!row};
 }
 const row=await db.transaction(async tx=>{
  const item=await one<Transfer>(select+' FOR UPDATE',params,tx);
  if(!item)throw new NotFoundException('上传已失效');
  await taskInScope(scope,item.task_id,tx);
  if(item.state!=='uploading')return item;
  if(Number(item.received)!==Number(item.total))throw new ConflictException('文件还未上传完成');
  await tx.query("UPDATE shared_file_transfers SET state='finishing' WHERE id=$1",[id]);
  return item;
 });
 if(row.state!=='uploading')return {state:row.state,result:row.result};
 try{
  const result=await storeFile(actor,{path:staging(id),originalname:row.asset_name,size:Number(row.total)} as Express.Multer.File,undefined,async (saved,tx,attachNewFile)=>{
   const task=await taskInScope(scope,row.task_id,tx,true);
   const component=task.workspace.components?.find((entry:any)=>entry.id===row.component_id);
   if(component?.type==='upload')await attachNewFile(row.task_id,component.id);
   else if(component?.type==='download'||row.component_id===null){
    await tx.query('INSERT INTO asset_task_relations(asset_id,task_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[saved.asset_id,row.task_id]);
   }else throw new ConflictException('文件组件已修改');
   await tx.query("UPDATE shared_file_transfers SET state='done',result=$2 WHERE id=$1",[id,JSON.stringify(saved)]);
  });
  await indexMedia(actor,row.task_id,result.asset_id,result.version_id).catch(()=>{});
  return {state:'done',result};
 }catch(error){
  await fs.rm(staging(id),{force:true}).catch(()=>{});
  await db.query("UPDATE shared_file_transfers SET state='failed' WHERE id=$1 AND state='finishing'",[id]);
  throw error;
 }
}

export async function sharedWorkspaceOperation(actor:Actor,scope:Scope,operation:any){
 const kind=operation?.kind;
 if(!uuid(scope.grant))throw new ForbiddenException('共享授权无效');
 if(kind==='people')return (await peopleOptions(actor)).map(({id,display_name,role,identity,org_unit,tags})=>({id,display_name,role,identity,org_unit,tags}));
 if(kind==='files')return scopeAssets(actor,scope.project,scope.event);
 if(kind==='media')return mediaList(actor,{project:scope.project,event:scope.event});
 if(kind==='summary'&&!scope.event)return projectSummary(actor,scope.project);
 if(kind==='timeline'&&!scope.event)return projectTimeline(actor,scope.project);
 if(kind==='media_preview'||kind==='media_download'){
  if(!uuid(operation.media_id))throw new NotFoundException('照片不存在');
  if(kind==='media_preview'){
   const image=await mediaThumbnail(actor,operation.media_id,'640');
   if(!image.buffer)throw new NotFoundException('无可用照片');
   return {src:'data:image/webp;base64,'+image.buffer.toString('base64')};
  }
  const image=await mediaFile(actor,operation.media_id);
  return downloadable(actor,scope,image.buffer,image.name.split('/').pop()||'照片');
 }
 if(kind==='media_remove'||kind==='media_restore'){
  if(!uuid(operation.id))throw new NotFoundException('照片不存在');
  return kind==='media_remove'?removeMediaEntry(actor,operation.id):restoreMediaEntry(actor,operation.id);
 }
 if(kind==='export_part'){
  const exportId=operation.id,entry=exportsInProgress.get(exportId),offset=Number(operation.offset);
  if(!entry||entry.owner!==actor.id||entry.grant!==scope.grant)throw new NotFoundException('下载已失效');
  if(!Number.isSafeInteger(offset)||offset<0||offset>=entry.size)throw new BadRequestException('文件位置无效');
  const handle=await fs.open(staging(exportId),'r');
  try{
   const buffer=Buffer.alloc(Math.min(partSize,entry.size-offset));
   const {bytesRead}=await handle.read(buffer,0,buffer.length,offset);
   return {data:buffer.subarray(0,bytesRead).toString('base64'),next:offset+bytesRead};
  }finally{await handle.close();}
 }
 if(kind==='download_part'){
  if(!uuid(operation.asset_id)||operation.version_id!=null&&!uuid(operation.version_id))throw new NotFoundException('共享文件不存在');
  const offset=Number(operation.offset);
  if(!Number.isSafeInteger(offset)||offset<0)throw new BadRequestException('文件位置无效');
  await assertAssetView(actor,operation.asset_id);
  const file=await one<{id:string;storage_key:string;original_filename:string;mime:string;size_bytes:string}>(`
   SELECT v.id,v.storage_key,COALESCE(v.original_filename,a.title) AS original_filename,v.mime,v.size_bytes
   FROM assets a JOIN asset_versions v ON v.asset_id=a.id JOIN (${sharedAssetLinks}) link ON link.asset_id=a.id
   WHERE a.id=$3 AND a.deleted_at IS NULL AND v.id=COALESCE($4::uuid,a.current_version_id)`,
   [scope.project,scope.event,operation.asset_id,operation.version_id??null]);
  if(!file)throw new NotFoundException('共享文件不存在');
  const total=Number(file.size_bytes);
  if(offset>total)throw new BadRequestException('文件位置无效');
  const length=Math.min(partSize,total-offset),data=length?await readObjectPart(file.storage_key,offset,length):Buffer.alloc(0);
  return {name:file.original_filename,mime:file.mime,total,version_id:file.id,data:data.toString('base64'),next:offset+data.length};
 }
 if(kind==='upload_start')return startTransfer(actor,scope,operation);
 if(['upload_part','upload_status','upload_finish','upload_cancel'].includes(kind))return transfer(actor,scope,operation);
 if(kind==='remove'){
  const type=operation.type,id=operation.id;
  if(type==='task')await taskInScope(scope,id);
  else if(type==='event')await eventInScope(scope,id);
  else if(type!=='project'||id!==scope.project||scope.event)throw new ForbiddenException('只能移除共享范围内的内容');
  return db.transaction(async tx=>{
   if(type==='task')await taskInScope(scope,id,tx,true);
   if(type==='event')await eventInScope(scope,id,tx);
   return softDelete(actor,type,id,tx,true);
  });
 }
 if((kind==='assignments'||kind==='archive')&&!scope.event){
  if(kind==='assignments')return downloadable(actor,scope,Buffer.from(await assignmentCsv(actor,scope.project)),'分工记录.csv');
  const result=await exportProject(actor,scope.project);return downloadable(actor,scope,result.buffer,result.name);
 }
 if(kind==='document_list'||kind==='document_create'){
  const task=await taskInScope(scope,operation.task_id);
  const component_id=operation.component_id;
  if(!task.workspace?.components?.some((item:any)=>item.id===component_id&&item.type==='document'))throw new NotFoundException('在线文档组件不存在');
  if(kind==='document_list')return documents.documentList(actor,{task_id:task.id,component_id,limit:100});
  return documents.createDocument(actor,{task_id:task.id,component_id,kind:operation.document_kind,title:operation.title});
 }
 if(kind==='document_index')return documents.documentList(actor,{...operation.body,project:scope.project});
 if(kind==='document_parse'){
  const task=await taskInScope(scope,operation.body?.task_id);
  return documents.createParsedDocument(actor,{...operation.body,task_id:task.id});
 }
 if(kind==='event_sheet')return documents.eventOnlineSheet(actor,await eventInScope(scope,operation.event_id));
 if(typeof kind==='string'&&kind.startsWith('document_')){
  const id=await documentInScope(scope,operation.document_id);
  switch(kind){
   case 'document_detail':return documents.documentDetail(actor,id);
   case 'document_context':return documents.documentContext(actor,id);
   case 'document_sync':return documents.syncDocument(actor,id,operation.body);
   case 'document_leave':return documents.leaveDocument(actor,id,operation.body);
   case 'document_share':return documents.shareDocument(actor,id);
   case 'document_publish':return documents.publishSurvey(actor,id,operation.body);
   case 'document_results':return documents.surveyResults(actor,id,operation.body||{});
   case 'document_results_sheet':return documents.surveyResultSheet(actor,id);
   case 'document_editable_copy':return documents.copyResultSheet(actor,id);
   case 'document_copy':return documents.copyDocument(actor,id);
   case 'document_delete':return documents.deleteDocument(actor,id);
   case 'document_permissions':return documents.documentPermissions(actor,id);
   case 'document_update_permissions':return documents.updateDocumentPermissions(actor,id,operation.body);
   case 'document_export_word':{const file=await documents.exportWord(actor,id);return downloadable(actor,scope,file.buffer,file.name);}
   case 'document_export_sheet':{const file=await documents.exportSheet(actor,id);return downloadable(actor,scope,Buffer.from(file.buffer),file.name);}
   case 'document_export_pdf':await documents.documentContext(actor,id);return {ok:true};
   case 'document_image':{
    const {media_id,data}=operation.body??{};
    if(media_id!=null&&!uuid(media_id))throw new NotFoundException('照片不存在');
    if(!media_id&&(typeof data!=='string'||data.length>360000||!(/^[A-Za-z0-9+/]+={0,2}$/.test(data))))
     throw new BadRequestException('共享文档图片过大或格式无效');
    const local=typeof data==='string'?{buffer:Buffer.from(data,'base64'),mimetype:'image/webp'} as Express.Multer.File:undefined;
    const result=await documents.documentImage(actor,id,local,media_id);
    const input=Buffer.from(result.src.split(',')[1],'base64');
    const image=sharp(input,{limitInputPixels:40_000_000}).rotate().resize({width:1280,height:1280,fit:'inside',withoutEnlargement:true});
    let output=await image.clone().webp({quality:78}).toBuffer();
    if(output.length>245000)output=await image.resize({width:800,height:800,fit:'inside'}).webp({quality:63}).toBuffer();
    if(output.length>245000)throw new BadRequestException('图片细节过多，请缩小后插入');
    return {src:'data:image/webp;base64,'+output.toString('base64')};
   }
  }
 }
 const task=await taskInScope(scope,operation?.task_id);
 switch(kind){
  case 'task':return taskDetail(actor,task.id);
  case 'messages':return cardMessages(actor,task.id,operation.before,operation.component_id);
  case 'message_add':return addCardMessage(actor,task.id,operation.body);
  case 'reminders':return cardReminders(actor,task.id);
  case 'reminder_add':return sendCardReminder(actor,task.id,operation.body);
  case 'reviews':return taskReviews(actor,task.id);
  case 'review_submit':return submitTaskReview(actor,task.id,operation.body);
  case 'review_withdraw':return withdrawTaskReview(actor,task.id,operation.round_id);
  case 'review_act':return actOnTaskReview(actor,task.id,operation.round_id,operation.body);
  default:throw new BadRequestException('共享工作台操作无效');
 }
}
