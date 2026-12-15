import {PayloadTooLargeException,ServiceUnavailableException} from '@nestjs/common';
import {config} from './config';
import {db, many, one,SqlClient} from './db';
import {Actor, requireRole} from './security';
import {storedObjectSizes} from './storage';
import {readdir,stat} from 'node:fs/promises';
import path from 'node:path';
import {organizationSettings} from './deployed-organization';

const MiB = 1024 ** 2;
export async function uploadPolicy() {
 const org=organizationSettings();
 const limit = org?.max_upload_mib??2048;
 return {max_upload_mib:limit, max_upload_bytes:limit * MiB};
}

export async function checkOrganizationQuota(tx:SqlClient,size:number){
 const org=organizationSettings();
 if(!org)return;
 // Serialize quota reservations until the upload commits, including writes to the media library.
 await tx.query("SELECT pg_advisory_xact_lock(hashtext('org-os:storage-quota'))");
 const result=await one<{bytes:string}>(`SELECT
  (SELECT COALESCE(sum(size_bytes),0) FROM asset_versions)+
  (SELECT COALESCE(sum(size_bytes),0) FROM media_library) AS bytes`,[],tx);
 if(Number(result!.bytes)+size>org.quota_bytes)throw new PayloadTooLargeException('组织文件容量已用完');
}

const extensions:Record<string,RegExp>={
 image:/\.(?:png|jpe?g|webp|heic|heif|gif|svg|bmp|tiff?|avif|ico|dng|raw)$/i,
 video:/\.(?:mp4|mov|mkv|avi|webm|mpeg|mpg|m4v|wmv|flv|3gp)$/i,
 audio:/\.(?:mp3|m4a|aac|wav|wave|flac|ogg|oga|opus|wma|amr|aiff?|alac|caf|m4b|mid|midi)$/i,
 document:/\.(?:pdf|docx?|xlsx?|pptx?|txt|md|csv|tsv|odt|ods|odp|rtf|wps|et|dps)$/i,
 archive:/\.(?:zip|rar|7z|gz|tar|bz2|xz|tgz|zst)$/i,
};
function fileCategory(name:string,mime:string) {
 if(mime.startsWith('image/')||extensions.image.test(name))return 'image';
 if(mime.startsWith('audio/')||extensions.audio.test(name))return 'audio';
 if(mime.startsWith('video/')||extensions.video.test(name))return 'video';
 if(mime.startsWith('text/')||/pdf|officedocument|msword|ms-excel|ms-powerpoint/.test(mime)||extensions.document.test(name))return 'document';
 return /zip|archive|rar|compressed/.test(mime)||extensions.archive.test(name)?'archive':'other';
}

async function directoryBytes(root:string){
 let bytes=0;
 const pending=[root];
 while(pending.length){
  const folder=pending.pop()!;
  const entries=await readdir(folder,{withFileTypes:true}).catch(error=>{if(error.code==='ENOENT')return [];throw error;});
  for(const entry of entries)if(entry.isDirectory())pending.push(path.join(folder,entry.name));
  const files=entries.filter(entry=>entry.isFile());
  for(let i=0;i<files.length;i+=32)await Promise.all(files.slice(i,i+32).map(async entry=>{
   const file=await stat(path.join(folder,entry.name)).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
   bytes+=file?.size||0;
  }));
 }
 return bytes;
}

let runtimeSize:{expires:number;value:Promise<number|null>}|undefined;
function runtimeBytes(){
 if(!runtimeSize||runtimeSize.expires<=Date.now()){
  const root=path.resolve(__dirname,'../../../');
  const webBuild=process.env.NODE_ENV==='development'?'.next-dev':'.next';
  const value=Promise.all(['apps/api/dist','apps/web/'+webBuild,'apps/web/public','node_modules'].map(folder=>directoryBytes(path.join(root,folder))))
   .then(sizes=>sizes.reduce((sum,size)=>sum+size,0)).catch(()=>null);
  runtimeSize={expires:Date.now()+300000,value};
 }
 return runtimeSize.value;
}

export async function systemUsage(actor:Actor){
 requireRole(actor,'admin');
 const [runtime,database]=await Promise.all([runtimeBytes(),(config.databaseUrl
  ?one<{bytes:string}>('SELECT pg_database_size(current_database()) AS bytes').then(row=>row?Number(row.bytes):null)
  :directoryBytes(path.join(config.dataDir,'postgres'))).catch(()=>null)]);
 return {runtime_bytes:runtime,database_bytes:database,bytes:runtime===null||database===null?null:runtime+database};
}

export async function recordForegroundActivity(actor:Actor){
 await db.query(`INSERT INTO foreground_activity(bucket,actor_id)
  VALUES(date_trunc('hour',now())+floor(extract(minute from now())/15)*interval '15 minutes',$1)
  ON CONFLICT DO NOTHING`,[actor.id]);
 return {recorded:true};
}

let overviewCache:{data:Awaited<ReturnType<typeof readOverview>>;expires:number}|undefined;
let overviewRequest:ReturnType<typeof readOverview>|undefined;
export async function storageOverview(actor:Actor,force=false) {
 requireRole(actor,'admin');
 if(!force&&overviewCache&&overviewCache.expires>Date.now())return overviewCache.data;
 if(!overviewRequest)overviewRequest=readOverview().then(data=>{
  overviewCache={data,expires:Date.now()+60000};
  return data;
 }).finally(()=>{overviewRequest=undefined;});
 return overviewRequest;
}

async function readOverview(){
 const [objects,relations,activeProjects,policy,clock,activity]=await Promise.all([
  many<{storage_key:string;asset_id:string;name:string;mime:string;deleted:boolean}>(`
   SELECT v.storage_key,a.id AS asset_id,COALESCE(v.original_filename,a.title) AS name,v.mime,a.deleted_at IS NOT NULL AS deleted
   FROM asset_versions v JOIN assets a ON a.id=v.asset_id
   UNION ALL SELECT m.storage_key,a.id,m.entry_name,m.mime,a.deleted_at IS NOT NULL
   FROM media_library m JOIN assets a ON a.id=m.asset_id`),
  many<{asset_id:string;project_id:string;name:string}>(`
   WITH links AS (
    SELECT asset_id,project_id FROM asset_project_relations
    UNION SELECT r.asset_id,e.project_id FROM asset_event_relations r JOIN events e ON e.id=r.event_id
    UNION SELECT r.asset_id,t.project_id FROM asset_task_relations r JOIN tasks t ON t.id=r.task_id
   ) SELECT l.asset_id,l.project_id,p.name FROM links l JOIN projects p ON p.id=l.project_id`),
  many<{id:string;name:string}>('SELECT id,name FROM projects WHERE deleted_at IS NULL'),
  uploadPolicy(),
  one<{day:string}>("SELECT (now() AT TIME ZONE 'Asia/Shanghai')::date::text AS day"),
  many<{day:string;slots:number;people:number}>(`
   WITH period AS (SELECT (((now() AT TIME ZONE 'Asia/Shanghai')::date - 364)::timestamp AT TIME ZONE 'Asia/Shanghai') AS first_day),
   intervals AS (
    SELECT bucket,actor_id FROM foreground_activity,period WHERE bucket>=first_day AND bucket<=now()
    UNION
    SELECT date_trunc('hour',created_at)+floor(extract(minute from created_at)/15)*interval '15 minutes',actor_id
    FROM audit_logs,period WHERE actor_id IS NOT NULL AND action NOT IN ('automatic_photo_reminder','sync_identity')
    AND created_at>=first_day AND created_at<=now()
   )
   SELECT (bucket AT TIME ZONE 'Asia/Shanghai')::date::text AS day,count(*)::int AS slots,count(DISTINCT actor_id)::int AS people
   FROM intervals
   GROUP BY 1 ORDER BY 1`),
 ]);
 let sizes:Map<string,number>;
 try {sizes=await storedObjectSizes(new Set(objects.map(object=>object.storage_key)));}
 catch {throw new ServiceUnavailableException('无法读取文件存储清单，请检查存储服务的连接和读取权限');}

 // Asset versions supply the original filename for an object also shown in the gallery.
 const files=new Map<string,typeof objects[number]>();
 for(const object of objects)if(!files.has(object.storage_key))files.set(object.storage_key,object);
 const owners=new Map<string,Map<string,string>>();
 for(const row of relations){
  const projects=owners.get(row.asset_id)??new Map<string,string>();
  projects.set(row.project_id,row.name);owners.set(row.asset_id,projects);
 }
 const projects=new Map(activeProjects.map(project=>[project.id,{...project,bytes:0}]));
 const categories={image:0,video:0,audio:0,document:0,archive:0,other:0};
 const largest:{asset_id:string|null;name:string;bytes:number;category:string;deleted:boolean}[]=[];
 let totalBytes=0,trashBytes=0;
 for(const [key,bytes] of sizes){
  const file=files.get(key);
  const category=fileCategory(file?.name||key,file?.mime||'');
  totalBytes+=bytes;
  categories[category]+=bytes;
  if(file?.deleted)trashBytes+=bytes;
  const assigned=owners.get(file?.asset_id||'');
  const shares=assigned?.size?[...assigned.entries()].sort(([a],[b])=>a.localeCompare(b)):[['unassigned','未归类文件']];
  const perProject=Math.floor(bytes/shares.length);
  shares.forEach(([id,name],index)=>{
   const row=projects.get(id)??{id,name,bytes:0};
   row.bytes+=perProject+(index<bytes%shares.length?1:0);projects.set(id,row);
  });
  largest.push({asset_id:file?.asset_id||null,name:file?.name||'未登记文件',bytes,category,deleted:!!file?.deleted});
 }
 return {
  ...policy,quota_bytes:organizationSettings()?.quota_bytes??null,backend:config.s3Bucket?'object':'local',bytes:totalBytes,objects:sizes.size,trash_bytes:trashBytes,
  projects:[...projects.values()].sort((a,b)=>b.bytes-a.bytes||a.name.localeCompare(b.name,'zh-CN')),categories,
  largest:largest.sort((a,b)=>b.bytes-a.bytes).slice(0,20),
  activity,today:clock!.day,
 };
}
