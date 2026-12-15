import {BadRequestException} from '@nestjs/common';
import {filterVisibleAssets} from './asset-access';
import {db,many} from './db';
import {featureSettings} from './feature-settings';
import {Actor} from './security';
import {filterTasks} from './task-features';
import {taskPreset,catalog} from './task-catalog';
const pageSize=12;
type Message={id:string;sender_name:string;body:string;created_at:string};
const messageContent=`NULLIF(btrim(m.body),'') IS NOT NULL AND (m.component_id IS NULL OR EXISTS(
 SELECT 1 FROM jsonb_array_elements(COALESCE(t.workspace->'components','[]'::jsonb)) c
 WHERE c->>'id'=m.component_id AND c->>'type' IN ('message_board','text')))`;
const linkedDownloads=`
 SELECT t.id AS task_id,a.id AS asset_id,a.current_version_id FROM tasks t
 CROSS JOIN LATERAL jsonb_array_elements(COALESCE(t.workspace->'components','[]'::jsonb)) c
 CROSS JOIN LATERAL jsonb_array_elements_text(COALESCE(c->'asset_ids','[]'::jsonb)) x(asset_id)
 JOIN assets a ON a.id::text=x.asset_id
 WHERE t.id=ANY($1::uuid[]) AND c->>'type'='download' AND a.current_version_id IS NOT NULL`;

function taskType(task:any,templatesByName:Map<string,any>){
 const title=String(task.title).trim().normalize('NFC');
 const key=task.workspace?.template_key;
 const template=taskPreset(key);
 if(template&&!key.startsWith('blank-')&&!['file','note'].includes(key))return template;
 return templatesByName.get(title)||{key:'title:'+title,name:title,category:'自定义任务'};
}

export async function materialCollections(actor:Actor,query:any){
 const reusable=catalog.filter(t=>!t.key.startsWith('blank-'));
 const templatesByName=new Map(reusable.map(t=>[t.name,t]));
 const type=typeof query.type==='string'?query.type:'';
 const semester=typeof query.semester==='string'?query.semester:'';
 if(type.length>300||semester&&!/^\d{4}-(spring|autumn)$/.test(semester))throw new BadRequestException('资料筛选条件无效');
 const requestedPage=Math.max(0,Math.floor(Number(query.page)||0));
 return db.transaction(async tx=>{
  const {workspace_mode}=featureSettings();
  const rows=await filterTasks(actor,await many<any>(`
   SELECT t.id,t.title,t.notes,t.workspace,t.project_id,t.event_id,e.canonical_name AS event_name,
    e.time_spec->'date'->>'value' AS event_date,p.name AS project_name,p.semester_year,p.semester_season,
    EXISTS(SELECT 1 FROM task_card_messages m WHERE m.task_id=t.id AND ${messageContent}) AS has_messages
   FROM tasks t JOIN events e ON e.id=t.event_id JOIN projects p ON p.id=e.project_id
   WHERE t.deleted_at IS NULL AND e.deleted_at IS NULL AND p.deleted_at IS NULL
   ORDER BY p.semester_year DESC,p.semester_season ASC,e.time_spec->'date'->>'value' DESC NULLS LAST,
    p.name,e.sort_order,t.created_at,t.id`,[],tx),tx);
  const links=rows.length?await many<any>(`
   WITH linked AS (
    SELECT r.task_id,r.asset_id FROM asset_task_relations r WHERE r.task_id=ANY($1::uuid[])
     AND EXISTS(SELECT 1 FROM asset_versions v WHERE v.asset_id=r.asset_id)
    UNION
    SELECT task_id,asset_id FROM (${linkedDownloads}) d
   )
   SELECT r.task_id,a.id,a.created_by,a.view_policy,a.edit_policy
   FROM linked r JOIN assets a ON a.id=r.asset_id WHERE a.deleted_at IS NULL`,[rows.map(t=>t.id)],tx):[];
  const distinctAssets=[...new Map(links.map(row=>[row.id,row])).values()];
  const allowed=new Set((await filterVisibleAssets(actor,distinctAssets,tx)).map(a=>a.id));
  const tasksWithFiles=new Set(links.filter(row=>allowed.has(row.id)).map(row=>row.task_id));
  const populated=rows.flatMap(({notes,workspace,has_messages,...task})=>{
   const texts=[{label:'任务说明',text:notes},...(workspace?.components||[])
    .filter((c:any)=>['text','check'].includes(c.type)).map(({label,text}:any)=>({label,text}))]
    .filter(item=>typeof item.text==='string'&&item.text.trim());
   if(!texts.length&&!has_messages&&!tasksWithFiles.has(task.id))return [];
   return [{...task,texts,material_type:taskType({...task,workspace},templatesByName)}];
  });
  const populatedTypes=new Map(populated.map(t=>[t.material_type.key,t.material_type]));
  const types=[...new Map([...reusable.filter(t=>populatedTypes.has(t.key)),...populatedTypes.values()]
   .map(({key,name,category})=>[key,{key,name,category}])).values()];
  const selected=populated.filter(t=>t.material_type.key===type);
  const semesters=[...new Map(selected.map(t=>[
   `${t.semester_year}-${t.semester_season}`,{semester_year:t.semester_year,semester_season:t.semester_season},
  ])).values()];
  const candidates=selected.filter(t=>!semester||semester===`${t.semester_year}-${t.semester_season}`);
  const base={types,semesters,workspace_mode,page_size:pageSize};
  if(!candidates.length)return {...base,items:[],total:0,page:0};

  const page=Math.min(requestedPage,Math.max(0,Math.ceil(candidates.length/pageSize)-1));
  const pageItems=candidates.slice(page*pageSize,(page+1)*pageSize);
  const taskIds=pageItems.map(t=>t.id);
  const files=await many<any>(`
   WITH versions AS (
    SELECT r.task_id,v.id AS version_id FROM asset_task_relations r JOIN asset_versions v ON v.asset_id=r.asset_id
    WHERE r.task_id=ANY($1::uuid[])
    UNION
    SELECT task_id,current_version_id FROM (${linkedDownloads}) d
   )
   SELECT r.task_id,a.id AS asset_id,v.id AS version_id,
    COALESCE(v.original_filename,a.title) AS title,v.mime,v.created_at AS uploaded_at,ac.display_name AS uploader_name
   FROM versions r JOIN asset_versions v ON v.id=r.version_id JOIN assets a ON a.id=v.asset_id
   LEFT JOIN accounts ac ON ac.id=v.uploaded_by
   WHERE a.deleted_at IS NULL AND a.id=ANY($2::uuid[]) ORDER BY v.created_at DESC,v.id`,[taskIds,[...allowed]],tx);
  const filesByTask=new Map<string,{asset_id:string;version_id:string;title:string;mime:string;uploaded_at:string;uploader_name:string|null}[]>();
  for(const {task_id,asset_id,version_id,title,mime,uploaded_at,uploader_name} of files){
   const list=filesByTask.get(task_id)||[];
   list.push({asset_id,version_id,title,mime,uploaded_at,uploader_name});
   filesByTask.set(task_id,list);
  }
  const messageRows=await many<any>(`
   WITH recent AS (
    SELECT m.task_id,m.id,m.sender_name,m.body,m.created_at,
     row_number() OVER (PARTITION BY m.task_id ORDER BY m.seq DESC) AS row,
     count(*) OVER (PARTITION BY m.task_id)::int AS total
    FROM task_card_messages m JOIN tasks t ON t.id=m.task_id
    WHERE m.task_id=ANY($1::uuid[]) AND ${messageContent}
   )
   SELECT * FROM recent WHERE row<=3 ORDER BY task_id,row`,[taskIds],tx);
  const messagesByTask=new Map<string,{items:Message[];total:number}>();
  for(const {task_id,id,sender_name,body,created_at,total} of messageRows){
   const messages=messagesByTask.get(task_id)||{items:[] as Message[],total};
   messages.items.push({id,sender_name,body,created_at});
   messagesByTask.set(task_id,messages);
  }
  const items=pageItems.map(({material_type,...task})=>({
   ...task,files:filesByTask.get(task.id)||[],messages:messagesByTask.get(task.id)||{items:[],total:0},
  }));
  return {...base,items,total:candidates.length,page};
 });
}
