import { BadRequestException, NotFoundException } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import JSZip from 'jszip';
import sharp from 'sharp';
import { db, inTransaction,many, one, SqlClient } from './db';
import { Actor, audit, emit } from './security';
import {requireOrganizationPermission} from './organization-permissions';
import { assertTaskAccess, taskVisible } from './task-features';
import { config } from './config';
import {featureSettings} from './feature-settings';
import {eventTimeForMode} from './event-dates';
import { readObject, removeObject, saveObjectFromQuarantine } from './storage';
import {listAssets, assertAssetView} from './asset-access';
import { checkOrganizationQuota } from './storage-management';

const imageMime=(name:string,buffer:Buffer)=>{
 const ext=path.extname(name).toLowerCase();
 if(buffer.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return 'image/png';
 if(buffer.subarray(0,3).equals(Buffer.from([0xff,0xd8,0xff])))return 'image/jpeg';
 if(ext==='.webp'&&buffer.subarray(0,4).toString()==='RIFF'&&buffer.subarray(8,12).toString()==='WEBP')return 'image/webp';
 if(ext==='.gif'&&(buffer.subarray(0,6).toString()==='GIF89a'||buffer.subarray(0,6).toString()==='GIF87a'))return 'image/gif';
 return null;
};
async function archiveImageEntries(buffer:Buffer,name:string){
 if(!/\.zip$/i.test(name))return [];
 const zip=await JSZip.loadAsync(buffer,{checkCRC32:false});
 // Do not start every decompression concurrently. Archives are untrusted input
 // and the count is bounded before any image buffer is allocated.
 return Object.values(zip.files).filter(e=>!e.dir&&/\.(png|jpe?g|webp|gif)$/i.test(e.name));
}
// Stop inflation while streaming, before an oversized image is materialized.
export function boundedImage(entry:JSZip.JSZipObject,limit:number):Promise<Buffer>{
 return new Promise((resolve,reject)=>{
  const chunks:Buffer[]=[];let size=0,stopped=false;
  const stream=entry.nodeStream('nodebuffer');
  stream.on('error',reject);
  stream.on('data',(part:Buffer)=>{
   if(stopped)return;const chunk=Buffer.from(part);size+=chunk.length;
   if(size>limit){stopped=true;stream.pause();(stream as NodeJS.ReadableStream & {destroy?:()=>void}).destroy?.();reject(new BadRequestException('图片包展开超过限额'));return;}
   chunks.push(chunk);
  });
  stream.on('end',()=>{if(!stopped)resolve(Buffer.concat(chunks,size));});
 });
}
export async function indexMedia(actor:Actor,taskId:string,assetId:string,versionId:string,tx:SqlClient=db){
 const task=await one<any>('SELECT * FROM tasks WHERE id=$1',[taskId],tx);
 const explicitKind=task?.workspace?.portfolio;
 const inferredDesign=/推送|海报|展板|易拉宝|KT板|横幅|PPT|党徽|团徽|宣传/.test(task?.title||'');
 const kind=explicitKind|| (inferredDesign?'design':null);if(!['photography','design'].includes(kind))return;
 const v=await one<any>('SELECT v.*,COALESCE(v.original_filename,a.title) AS title FROM asset_versions v JOIN assets a ON a.id=v.asset_id WHERE v.id=$1 AND a.id=$2',[versionId,assetId],tx);if(!v||v.gallery_excluded)return;
 const add=(client:SqlClient,name:string,key:string,mime:string,size=0)=>client.query('INSERT INTO media_library(id,task_id,asset_id,version_id,uploader_id,kind,entry_name,storage_key,mime,size_bytes) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(version_id,entry_name) DO NOTHING RETURNING id',[randomUUID(),taskId,assetId,versionId,v.uploaded_by,kind,name,key,mime,size]);
 if(v.mime.startsWith('image/')||kind==='design'){await add(tx,v.title,v.storage_key,v.mime);return;}
 if(v.mime!=='application/zip' && !/\.zip$/i.test(v.title||''))return;
 if(Number(v.size_bytes)>100*1024*1024)throw new BadRequestException('文件已保留；超过 100 MB 的压缩包暂不自动展开到图片库');
 const archiveBuffer=await readObject(v.storage_key);
 const entries=await archiveImageEntries(archiveBuffer,v.title||'');
 if(entries.length>500)throw new BadRequestException('图片包最多自动收录 500 张图片');
 let total=0;
 for(const entry of entries){
  const name=entry.name;
  if(await one('SELECT id FROM media_library WHERE version_id=$1 AND entry_name=$2',[versionId,name],tx))continue;
  const buffer=await boundedImage(entry,Math.min(20*1024*1024,100*1024*1024-total));total+=buffer.length;
  const mime=imageMime(name,buffer);if(!mime)continue;
  const key=randomUUID()+path.extname(name).toLowerCase();const temp=path.join(config.dataDir,'quarantine',key);
  try{await fs.mkdir(path.dirname(temp),{recursive:true});await fs.writeFile(temp,buffer,{flag:'wx'});await inTransaction(tx===db?undefined:tx,async client=>{
   await checkOrganizationQuota(client,buffer.length);
   if((await add(client,name,key,mime,buffer.length)).rows.length)await saveObjectFromQuarantine(temp,key,mime);
  });}
  catch(error){await removeObject(key);throw error;}finally{await fs.rm(temp,{force:true});}
 }
 await audit(tx,actor,'index_gallery','task',taskId,null,{version_id:versionId,images:entries.length});
}
export async function mediaList(actor:Actor,query:any){
 const rows=await many<any>(`SELECT m.*,t.title AS task_name,t.project_id,t.event_id,a.display_name AS uploader_name,p.name AS project_name,p.semester_year,p.semester_season,e.canonical_name AS event_name,t.workspace FROM media_library m JOIN tasks t ON t.id=m.task_id JOIN projects p ON p.id=t.project_id LEFT JOIN events e ON e.id=t.event_id LEFT JOIN accounts a ON a.id=m.uploader_id JOIN assets f ON f.id=m.asset_id JOIN asset_versions av ON av.id=m.version_id WHERE av.gallery_excluded=false AND m.removed_at IS NULL AND t.deleted_at IS NULL AND p.deleted_at IS NULL AND f.deleted_at IS NULL AND (t.event_id IS NULL OR e.deleted_at IS NULL) ORDER BY m.created_at DESC`);
 const from=String(query.from||''),to=String(query.to||''),search=String(query.search||'').trim().toLocaleLowerCase();
 const result=[];for(const r of rows){const day=new Date(r.created_at).toLocaleDateString('en-CA',{timeZone:'Asia/Shanghai'});const hay=`${r.entry_name} ${r.project_name||''} ${r.event_name||''} ${r.task_name||''}`.toLocaleLowerCase();if((!query.project||query.project===r.project_id)&&(!query.person||query.person===r.uploader_id)&&(!query.kind||query.kind===r.kind)&&(!from||day>=from)&&(!to||day<=to)&&(!search||hay.includes(search))&&await taskVisible(actor,r)){try{await assertAssetView(actor,r.asset_id);}catch(e){if(e instanceof NotFoundException)continue;throw e;}const {storage_key,workspace,...safe}=r;result.push(safe);}}
 const designTasks=String(query.kind||'')==='photography'?[]:await many<any>(`SELECT t.id,t.title,t.project_id,t.event_id,t.workspace,t.updated_at,a.id AS assignee_account_id,p.name AS project_name,e.canonical_name AS event_name,a.display_name AS uploader_name FROM tasks t JOIN projects p ON p.id=t.project_id LEFT JOIN events e ON e.id=t.event_id LEFT JOIN accounts a ON a.id=t.assignee_account_id WHERE t.deleted_at IS NULL AND p.deleted_at IS NULL AND (t.event_id IS NULL OR e.deleted_at IS NULL)`);
 for(const task of designTasks){const isDesign=task.workspace?.portfolio==='design'||/推送|海报|展板|易拉宝|KT板|横幅|PPT|宣传/.test(task.title||'');if(!isDesign||!await taskVisible(actor,task))continue;for(const component of task.workspace?.components||[]){if(component.type!=='text'||!component.text)continue;const match=String(component.text).match(/https?:\/\/[^\s，。；;]+/);const url=match?.[0];if(!url)continue;const createdAt=task.updated_at||new Date().toISOString(),hay=`${component.label||'链接'} ${task.title} ${task.project_name} ${task.event_name||''}`.toLocaleLowerCase(),day=new Date(createdAt).toLocaleDateString('en-CA',{timeZone:'Asia/Shanghai'});if((!query.project||query.project===task.project_id)&&(!query.person||query.person===task.assignee_account_id)&&(!from||day>=from)&&(!to||day<=to)&&(!search||hay.includes(search)))result.push({id:`link-${task.id}-${component.id}`,entry_name:component.label||task.title,mime:'text/url',external_url:url,task_id:task.id,project_id:task.project_id,event_id:task.event_id,project_name:task.project_name,event_name:task.event_name,task_name:task.title,uploader_id:task.assignee_account_id,uploader_name:task.uploader_name,created_at:createdAt,kind:'design'});}}
 return result;
}
async function visibleMedia(actor:Actor,id:string){
 const row=await one<any>(`SELECT m.*,COALESCE(NULLIF(m.size_bytes,0),v.size_bytes) AS source_size
  FROM media_library m JOIN asset_versions v ON v.id=m.version_id
  WHERE m.id=$1 AND m.removed_at IS NULL AND NOT v.gallery_excluded`,[id]);
 if(!row)throw new NotFoundException('图片不存在');
 await assertTaskAccess(actor,row.task_id);
 await assertAssetView(actor,row.asset_id);
 return row;
}
export async function mediaFile(actor:Actor,id:string){
 const row=await visibleMedia(actor,id);
 return {buffer:await readObject(row.storage_key),mime:row.mime,name:row.entry_name};
}

const previewWidths=[320,480,640,800];
const thumbnails=new Map<string,Buffer>(),pendingThumbnails=new Map<string,Promise<Buffer>>();
let thumbnailBytes=0;
let activeThumbnails=0;
const thumbnailWaiters:(()=>void)[]=[];

async function makeThumbnail(key:string,width:number){
 if(activeThumbnails>=3)await new Promise<void>(resolve=>thumbnailWaiters.push(resolve));
 else activeThumbnails++;
 try{
  return await sharp(await readObject(key),{limitInputPixels:100_000_000,failOn:'error'})
   .rotate().resize({width,height:width,fit:'inside',withoutEnlargement:true})
   .webp({quality:76,effort:3}).toBuffer();
 }finally{
  const next=thumbnailWaiters.shift();
  if(next)next();else activeThumbnails--;
 }
}

export async function mediaThumbnail(actor:Actor,id:string,requested:string|undefined,validator?:string){
 const row=await visibleMedia(actor,id);
 if(!String(row.mime).startsWith('image/')||Number(row.source_size)>80*1024**2)throw new NotFoundException('缩略图不可用');
 const width=previewWidths.find(size=>size>=Number(requested||640))??800;
 const key=createHash('sha256').update(`gallery-webp-v1:${row.storage_key}:${width}`).digest('hex');
 const etag='"'+key+'"';
 if(validator===etag)return {etag,buffer:null};
 const cached=thumbnails.get(key);
 if(cached){thumbnails.delete(key);thumbnails.set(key,cached);return {etag,buffer:cached};}
 let pending=pendingThumbnails.get(key);
 if(!pending){
  pending=makeThumbnail(row.storage_key,width).then(buffer=>{
   thumbnails.set(key,buffer);
   thumbnailBytes+=buffer.length;
   while(thumbnailBytes>24*1024**2||thumbnails.size>350){
    const oldest=thumbnails.keys().next().value!;
    thumbnailBytes-=thumbnails.get(oldest)!.length;
    thumbnails.delete(oldest);
   }
   return buffer;
  }).catch(()=>{throw new NotFoundException('缩略图不可用');}).finally(()=>pendingThumbnails.delete(key));
  pendingThumbnails.set(key,pending);
 }
 return {etag,buffer:await pending};
}
export async function removeMediaEntry(actor:Actor,id:string){
 return db.transaction(async tx=>{
  const row=await one<any>('SELECT * FROM media_library WHERE id=$1 AND removed_at IS NULL FOR UPDATE',[id],tx);
  if(!row)throw new NotFoundException('照片不存在');
  await requireOrganizationPermission(actor,'gallery_manage',tx,{ownerId:row.uploader_id});
  await assertTaskAccess(actor,row.task_id,false,tx);
  await assertAssetView(actor,row.asset_id,tx);
  await tx.query('UPDATE media_library SET removed_at=now(),removed_by=$2 WHERE version_id=$1 AND removed_at IS NULL',[row.version_id,actor.id]);
  await tx.query('UPDATE asset_versions SET gallery_excluded=true WHERE id=$1',[row.version_id]);
  await audit(tx,actor,'remove_from_gallery','media',id,row,{removed_at:new Date().toISOString()});
  return {id,removed:true};
 });
}
export async function restoreMediaEntry(actor:Actor,id:string){
 return db.transaction(async tx=>{
  const row=await one<any>('SELECT * FROM media_library WHERE id=$1 AND removed_at IS NOT NULL FOR UPDATE',[id],tx);
  if(!row)throw new NotFoundException('已恢复或不存在的照片记录');
  await requireOrganizationPermission(actor,'gallery_manage',tx,{ownerId:row.uploader_id});
  await assertTaskAccess(actor,row.task_id,false,tx);
  await assertAssetView(actor,row.asset_id,tx);
  await tx.query('UPDATE media_library SET removed_at=NULL,removed_by=NULL WHERE version_id=$1',[row.version_id]);
  await tx.query('UPDATE asset_versions SET gallery_excluded=false WHERE id=$1',[row.version_id]);
  await audit(tx,actor,'restore_gallery','media',id,row,{removed_at:null});
  return {id,restored:true};
 });
}
export async function filePicker(actor:Actor){
 const assets=await listAssets(actor);const links=await many<any>(`SELECT r.asset_id,t.id AS task_id,t.title AS task_name,e.id AS event_id,e.canonical_name AS event_name,p.id AS project_id,p.name AS project_name FROM asset_task_relations r JOIN tasks t ON t.id=r.task_id JOIN projects p ON p.id=t.project_id LEFT JOIN events e ON e.id=t.event_id WHERE t.deleted_at IS NULL AND p.deleted_at IS NULL AND (e.id IS NULL OR e.deleted_at IS NULL)`);
 return assets.map((a:any)=>({id:a.id,title:a.title,mime:a.mime,version_id:a.current_version_id,paths:links.filter(l=>l.asset_id===a.id)}));
}
let running=false;
export async function refreshPhotoStates(){if(running)return;running=true;try{await db.transaction(async tx=>{
 const actor=await one<Actor>("SELECT id,display_name,role FROM accounts WHERE role='admin' ORDER BY created_at LIMIT 1",[],tx);if(!actor)return;
 const rows=await many<any>("SELECT t.*,e.time_spec FROM tasks t JOIN events e ON e.id=t.event_id JOIN projects p ON p.id=t.project_id WHERE t.deleted_at IS NULL AND e.deleted_at IS NULL AND p.deleted_at IS NULL AND t.workspace->>'auto_after_event'='true' AND COALESCE(t.workspace->>'state_manual','false')<>'true'",[],tx);
 const {workspace_mode}=featureSettings();
 for(const t of rows){if(await one('SELECT r.asset_id FROM asset_task_relations r JOIN assets a ON a.id=r.asset_id WHERE r.task_id=$1 AND a.deleted_at IS NULL LIMIT 1',[t.id],tx))continue;const time=eventTimeForMode(t.time_spec,workspace_mode);const date=time.end_date?.value||time.date?.value;const state=date&&Date.parse(`${date}T${t.time_spec.time_of_day?.end||'23:59'}:00+08:00`)<=Date.now()?'todo':'not_needed';if(t.workspace.state===state)continue;await tx.query("UPDATE tasks SET workspace=jsonb_set(workspace,'{state}',$2::jsonb),version=version+1 WHERE id=$1",[t.id,JSON.stringify(state)]);await audit(tx,actor,'automatic_photo_reminder','task',t.id,{state:t.workspace.state},{state});await emit(tx,'TaskChanged',{id:t.id});}
 });}finally{running=false;}}
