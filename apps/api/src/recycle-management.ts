import {BadRequestException,ConflictException,NotFoundException} from '@nestjs/common';
import {db,many,one,SqlClient} from './db';
import {removeObject,storedObjectSize} from './storage';
import {Actor, audit, requireRole} from './security';
import {restoreAccount} from './accounts';
import {restore} from './work';
import {restoreMediaEntry} from './media';
import {restoreDocument} from './online-documents';

const entries=`
 SELECT 'project' AS type,id,name AS label,deleted_at FROM projects WHERE deleted_at IS NOT NULL
 UNION ALL SELECT 'event',id,canonical_name,deleted_at FROM events WHERE deleted_at IS NOT NULL
 UNION ALL SELECT 'task',id,title,deleted_at FROM tasks WHERE deleted_at IS NOT NULL
 UNION ALL SELECT 'asset',id,title,deleted_at FROM assets WHERE deleted_at IS NOT NULL
 UNION ALL SELECT 'document',id,title,deleted_at FROM online_documents WHERE deleted_at IS NOT NULL
 UNION ALL SELECT 'account',id,display_name,deleted_at FROM accounts WHERE deleted_at IS NOT NULL AND purged_at IS NULL
 UNION ALL SELECT 'media',id,entry_name,removed_at FROM (
  SELECT DISTINCT ON(m.version_id) m.id,m.entry_name,m.removed_at FROM media_library m
  JOIN assets a ON a.id=m.asset_id
  WHERE m.removed_at IS NOT NULL AND a.deleted_at IS NULL ORDER BY m.version_id,m.id
 ) media`;
const daySql="(deleted_at AT TIME ZONE 'Asia/Shanghai')::date";
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const tables={project:'projects',event:'events',task:'tasks',asset:'assets',document:'online_documents',account:'accounts',media:'media_library'} as const;
export type RecycleType=keyof typeof tables;
type Entry={type:RecycleType;id:string;label:string|null;deleted_at:string;day:string};
const order:RecycleType[]=['project','event','task','asset','account','document','media'];

async function sizesFor(rows:Entry[]){
 const assets=rows.filter(r=>r.type==='asset').map(r=>r.id);
 const media=rows.filter(r=>r.type==='media').map(r=>r.id);
 const objects=await many<{id:string;storage_key:string;size_bytes:string|null}>(`
   SELECT asset_id AS id,storage_key,size_bytes FROM asset_versions WHERE asset_id=ANY($1::uuid[])
   UNION ALL SELECT m.asset_id,m.storage_key,NULL FROM media_library m WHERE m.asset_id=ANY($1::uuid[])
   UNION ALL SELECT chosen.id,m.storage_key,v.size_bytes FROM media_library chosen
   JOIN media_library m ON m.version_id=chosen.version_id
   LEFT JOIN asset_versions v ON v.id=m.version_id AND v.storage_key=m.storage_key
   WHERE chosen.id=ANY($2::uuid[])`,[assets,media]);
 const unique=new Map<string,typeof objects[number]>();
 for(const row of objects){
  const key=row.id+'/'+row.storage_key;
  if(!unique.has(key)||row.size_bytes!==null)unique.set(key,row);
 }
 const totals=new Map<string,number|null>();
 const seen=new Map<string,Promise<number|null>>();
 const all=[...unique.values()];
 for(let i=0;i<all.length;i+=16){
  await Promise.all(all.slice(i,i+16).map(async row=>{
   if(row.size_bytes===null&&!seen.has(row.storage_key))seen.set(row.storage_key,storedObjectSize(row.storage_key).catch(()=>null));
   const size=row.size_bytes===null?await seen.get(row.storage_key)!:Number(row.size_bytes);
   totals.set(row.id,size===null||totals.get(row.id)===null?null:(totals.get(row.id)||0)+size);
  }));
 }
 return rows.map(row=>({...row,size_bytes:row.type==='asset'||row.type==='media'?(totals.has(row.id)?totals.get(row.id):0):null}));
}

export async function recycleEntries(query:any={}){
 const date=typeof query.day==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(query.day)?query.day:null;
 if(query.day!==undefined&&!date)throw new BadRequestException('日期格式无效');
 if(query.selection==='true')return many(`SELECT type,id,${daySql}::text AS day FROM (${entries}) entries WHERE $1::text IS NULL OR ${daySql}::text=$1 ORDER BY deleted_at DESC,type,id`,[date]);
 const limit=query.limit===undefined?null:Math.min(100,Math.max(1,Math.floor(Number(query.limit)||25)));
 const offset=Math.max(0,Math.floor(Number(query.offset)||0));
 if(!Number.isSafeInteger(offset))throw new BadRequestException('分页参数无效');
 const rows=await many<Entry>(`SELECT *,${daySql}::text AS day FROM (${entries}) entries ORDER BY deleted_at DESC,type,id LIMIT $1 OFFSET $2`,[limit,offset]);
 return query.limit===undefined?rows:sizesFor(rows);
}

async function queueObjects(tx:SqlClient, keys:string[]){
 if(!keys.length)return;
 await tx.query(`INSERT INTO file_purge_jobs(storage_key)
  SELECT DISTINCT key FROM unnest($1::text[]) AS k(key)
  WHERE NOT EXISTS(SELECT 1 FROM asset_versions WHERE storage_key=k.key)
    AND NOT EXISTS(SELECT 1 FROM media_library WHERE storage_key=k.key)
  ON CONFLICT DO NOTHING`,[keys]);
}

async function purge(actor:Actor,type:RecycleType,id:string){
 return db.transaction(async tx=>{
  const row=await one<any>(`SELECT * FROM ${tables[type]} WHERE id=$1 AND ${type==='media'?'removed_at':'deleted_at'} IS NOT NULL FOR UPDATE`,[id],tx);
  // A selected child may already have been removed together with its parent.
  if(!row){
   if(await one(`SELECT id FROM ${tables[type]} WHERE id=$1`,[id],tx))throw new ConflictException('该条目已恢复，请刷新回收站');
   return;
  }
  if(type==='account'){
   if(row.purged_at)return;
   await tx.query('DELETE FROM person_contacts WHERE person_id IN (SELECT id FROM persons WHERE account_id=$1)',[id]);
   await tx.query('DELETE FROM person_tags WHERE person_id IN (SELECT id FROM persons WHERE account_id=$1)',[id]);
   await tx.query('DELETE FROM person_appointments WHERE person_id IN (SELECT id FROM persons WHERE account_id=$1)',[id]);
   await tx.query("UPDATE persons SET display_name='已删除人员',student_no=NULL,enrollment_year=NULL,org_unit=NULL,deleted_at=COALESCE(deleted_at,now()) WHERE account_id=$1",[id]);
   await tx.query('DELETE FROM notifications WHERE recipient_id=$1',[id]);
   await tx.query('DELETE FROM document_presence WHERE actor_id=$1',[id]);
   await tx.query("UPDATE accounts SET username=$2,password_hash='!',display_name='已删除账号',org_unit=NULL,purged_at=now() WHERE id=$1",[id,'purged:'+id]);
  }else if(type==='asset'||type==='media'){
   const keys=type==='asset'?await many<{storage_key:string}>(`SELECT storage_key FROM asset_versions WHERE asset_id=$1
       UNION SELECT storage_key FROM media_library WHERE asset_id=$1`,[id],tx):
     await many<{storage_key:string}>('SELECT storage_key FROM media_library WHERE version_id=$1',[row.version_id],tx);
   if(type==='asset')await tx.query('DELETE FROM assets WHERE id=$1',[id]);
   else await tx.query('DELETE FROM media_library WHERE version_id=$1 AND removed_at IS NOT NULL',[row.version_id]);
   await queueObjects(tx,keys.map(key=>key.storage_key));
  }else{
   if(type!=='document'){
    const scope={project:'t.project_id',event:'t.event_id',task:'t.id'}[type];
    const keys=await many<{storage_key:string}>(`SELECT DISTINCT m.storage_key FROM media_library m JOIN tasks t ON t.id=m.task_id WHERE ${scope}=$1`,[id],tx);
    await tx.query(`INSERT INTO asset_retained_task_rules(asset_id,task_id,allowed_tags)
      SELECT r.asset_id,t.id,t.workspace->'allowed_tags' FROM asset_task_relations r JOIN tasks t ON t.id=r.task_id
      WHERE ${scope}=$1 AND t.workspace->'allowed_tags' <> '[]'::jsonb ON CONFLICT DO NOTHING`,[id]);
    await tx.query(`INSERT INTO asset_retained_task_rules(asset_id,task_id,allowed_tags,exam_scope)
      SELECT r.asset_id,r.task_id,COALESCE(t.workspace->'allowed_tags','[]'::jsonb),r.scope
      FROM exam_file_scopes r JOIN tasks t ON t.id=r.task_id WHERE ${scope}=$1
      ON CONFLICT(asset_id,task_id) DO UPDATE SET exam_scope=EXCLUDED.exam_scope`,[id]);
    await tx.query(`DELETE FROM calendar_projection WHERE (source_type='task' AND source_id IN (SELECT t.id FROM tasks t WHERE ${scope}=$1))
      OR (source_type='event' AND source_id IN (SELECT id FROM events WHERE ${type==='project'?'project_id=$1':type==='event'?'id=$1':'false'}))`,[id]);
    await tx.query(`DELETE FROM ${tables[type]} WHERE id=$1`,[id]);
    await queueObjects(tx,keys.map(key=>key.storage_key));
   }else await tx.query('DELETE FROM online_documents WHERE id=$1',[id]);
  }
  await audit(tx,actor,'purge',type,id,null,{permanent:true});
 });
}

export async function changeRecycleEntries(actor:Actor,body:any){
 requireRole(actor,'admin');
 if(!['restore','purge'].includes(body?.action)||!Array.isArray(body?.items)||!body.items.length||
    body.items.some((item:any)=>!item||!Object.hasOwn(tables,item.type)||typeof item.id!=='string'||!uuid.test(item.id)))
  throw new BadRequestException('请选择有效的回收站条目');
 const action=body.action as 'restore'|'purge';
 if(action==='purge'&&body.confirmed!==true)throw new BadRequestException('请确认永久删除');
 const items=[...new Map<string,{type:RecycleType;id:string}>(body.items.map((item:any)=>[item.type+':'+item.id,{type:item.type,id:item.id}])).values()];
 items.sort((a,b)=>order.indexOf(a.type)-order.indexOf(b.type)||a.id.localeCompare(b.id));
 const succeeded:typeof items=[], failed:(typeof items[number]&{message:string})[]=[];
 for(const item of items){
  try{
   if(action==='purge')await purge(actor,item.type,item.id);
   else if(item.type==='document')await restoreDocument(actor,item.id);
   else if(item.type==='account')await restoreAccount(actor,item.id);
   else if(item.type==='media')await restoreMediaEntry(actor,item.id);
   else await restore(actor,item.type,item.id);
   succeeded.push(item);
  }catch(error){failed.push({...item,message:error instanceof BadRequestException||error instanceof NotFoundException||error instanceof ConflictException?error.message:'处理失败，请稍后重试'});}
 }
 return {succeeded,failed};
}

let processing=false;
export async function processFilePurges(){
 if(processing)return;
 processing=true;
 try{
  const jobs=await many<{storage_key:string}>('SELECT storage_key FROM file_purge_jobs WHERE next_attempt<=now() ORDER BY next_attempt LIMIT 25');
  for(const {storage_key:key} of jobs){
   try{await removeObject(key);await db.query('DELETE FROM file_purge_jobs WHERE storage_key=$1',[key]);}
   catch{await db.query("UPDATE file_purge_jobs SET next_attempt=now()+interval '1 minute' WHERE storage_key=$1",[key]);}
  }
 }finally{processing=false;}
}
