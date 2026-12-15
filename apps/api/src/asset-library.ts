import {BadRequestException} from '@nestjs/common';
import {many} from './db';
import {Actor} from './security';
import {listAssets} from './asset-access';
import {taskPreset} from './task-catalog';

export async function assetLibrary(actor:Actor,query:any){
 const from=String(query.from||''),to=String(query.to||'');
 for(const date of [from,to])if(date&&(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date))throw new BadRequestException('上传日期无效');
 if(from&&to&&from>to)throw new BadRequestException('开始日期不能晚于结束日期');
 const allowed=new Map((await listAssets(actor)).map((a:any)=>[a.id,a]));
 const paths=await many<any>(`SELECT r.asset_id,p.id AS project_id,p.name AS project_name,e.id AS event_id,e.canonical_name AS event_name,t.id AS task_id,t.title AS task_name,t.workspace->>'template_key' AS template_key FROM asset_task_relations r JOIN tasks t ON t.id=r.task_id JOIN projects p ON p.id=t.project_id LEFT JOIN events e ON e.id=t.event_id WHERE t.deleted_at IS NULL AND p.deleted_at IS NULL AND (e.id IS NULL OR e.deleted_at IS NULL)
 UNION ALL SELECT r.asset_id,p.id,p.name,e.id,e.canonical_name,NULL,NULL,NULL FROM asset_event_relations r JOIN events e ON e.id=r.event_id JOIN projects p ON p.id=e.project_id WHERE e.deleted_at IS NULL AND p.deleted_at IS NULL
 UNION ALL SELECT r.asset_id,p.id,p.name,NULL,NULL,NULL,NULL,NULL FROM asset_project_relations r JOIN projects p ON p.id=r.project_id WHERE p.deleted_at IS NULL`);
 const byAsset=new Map<string,any[]>();
 for(const row of paths){if(!allowed.has(row.asset_id))continue;const preset=taskPreset(row.template_key);const path={...row,type_key:row.task_id?(preset?.key||'custom'):null,type_name:row.task_id?(preset?.name||'自定义任务'):null};byAsset.set(row.asset_id,[...(byAsset.get(row.asset_id)||[]),path]);}
 const rows=(await many<any>(`SELECT a.id AS asset_id,a.title AS asset_title,a.asset_kind,a.created_by,v.id AS version_id,COALESCE(v.original_filename,a.title) AS title,v.version_no,v.created_at AS uploaded_at,v.size_bytes,v.mime,v.uploaded_by,a2.display_name AS uploader_name FROM assets a JOIN asset_versions v ON v.asset_id=a.id LEFT JOIN accounts a2 ON a2.id=v.uploaded_by WHERE a.deleted_at IS NULL ORDER BY v.created_at DESC,v.id`)).filter(r=>allowed.has(r.asset_id)).map(r=>({...r,display_kind:r.asset_kind==='image_set'?'图片集':'文件',permissions_restricted:allowed.get(r.asset_id).permissions_restricted,can_delete:allowed.get(r.asset_id).can_delete,paths:byAsset.get(r.asset_id)||[]}));
 const search=String(query.search||'').trim().toLocaleLowerCase();
 const filtered=rows.filter(r=>{
   const date=new Date(r.uploaded_at).toLocaleDateString('en-CA',{timeZone:'Asia/Shanghai'});
   return (!from||date>=from)&&(!to||date<=to)&&(!query.person||r.uploaded_by===query.person)&&(!search||`${r.title} ${r.asset_title}`.toLocaleLowerCase().includes(search))&&
    ((!query.project&&!query.event&&!query.type)||r.paths.some((p:any)=>(!query.project||p.project_id===query.project)&&(!query.event||p.event_id===query.event)&&(!query.type||p.type_key===query.type)));
 });
 const projects=[...new Map(rows.flatMap(r=>r.paths).map(p=>[p.project_id,{id:p.project_id,name:p.project_name}])).values()];
 const events=[...new Map(rows.flatMap(r=>r.paths).filter(p=>p.event_id).map(p=>[p.event_id,{id:p.event_id,name:[p.project_name,p.event_name].filter((name,index,names)=>name&&names.indexOf(name)===index).join(' ')}])).values()];
 const people=[...new Map(rows.filter(r=>r.uploaded_by).map(r=>[r.uploaded_by,{id:r.uploaded_by,name:r.uploader_name||'未知人员'}])).values()];
 const types=[...new Map(rows.flatMap(r=>r.paths).filter(p=>p.type_key).map(p=>[p.type_key,{id:p.type_key,name:p.type_name}])).values()];
 const page=Math.max(1,Math.floor(Number(query.page)||1)),size=25;
 return {items:filtered.slice((page-1)*size,page*size),total:filtered.length,page,page_size:size,projects,events,people,types};
}
