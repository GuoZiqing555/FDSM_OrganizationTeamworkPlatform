import {termDepartments} from './semester-structure';
import {BadRequestException,ConflictException,NotFoundException} from '@nestjs/common';
import {randomBytes,randomUUID} from 'node:crypto';
import {db,many,one,SqlClient} from './db';
import {Actor,anonymousActor,audit} from './security';
import {organizationBrand} from './deployed-organization';
import {canAccessOrganizationPermission,requireOrganizationPermission} from './organization-permissions';
import {featureSettings,requireFeature} from './feature-settings';
import {readObject} from './storage';
import {maxPosterSourceBytes,renderPosterImage} from './poster-rendering';

type MaterialKind='photo'|'presentation'|'news'|'document';
type Material={
 id:string;event_id:string;title:string;kind:MaterialKind;format?:string;
 asset_id?:string;version_id?:string;media_id?:string;body?:string;render_id?:string;
};
type SourceMaterial=Material&{storage_key?:string;source_size?:string|number};
type DisplayMaterial={id:string;event_id:string;title:string;kind:MaterialKind;body?:string;image_url?:string};
type Draft={
 title:string;description:string;department_ids:string[];event_ids:string[];
 department_intros:Record<string,string>;event_intros:Record<string,string>;
};
type Publication=Partial<Draft>&{
 materials:Material[];cover?:{id:string;event_id:string}|null;preview_version?:number;
};
type Stored={id:string;revision:number;draft:Partial<Draft>;publication:Publication|null;token:string|null;published_at:string|null;updated_at:string};
type Department={id:string;name:string};
type Event={id:string;name:string;project_name:string;department:string|null;date:string|null;location:string|null};
const uuid=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
const photoMimes=['image/jpeg','image/png','image/webp','image/gif','image/avif'];
const previewVersion=1;
const visitor=anonymousActor();
const publicTask=(alias:string)=>`COALESCE(${alias}.workspace->'allowed_tags','[]'::jsonb)='[]'::jsonb`;
const activeEvent='e.deleted_at IS NULL AND p.deleted_at IS NULL AND p.system_key IS NULL';
// Selecting an activity authorizes a rendered illustration. The original file keeps its own access policy.
const showcaseAsset=`a.deleted_at IS NULL AND COALESCE(a.view_policy->>'mode','public') IN ('public','authenticated')
 AND (a.exam_view_override OR NOT EXISTS(SELECT 1 FROM exam_file_scopes s WHERE s.asset_id=a.id))
 AND NOT EXISTS(SELECT 1 FROM asset_task_relations r JOIN tasks t ON t.id=r.task_id WHERE r.asset_id=a.id AND NOT (${publicTask('t')}))
 AND NOT EXISTS(SELECT 1 FROM asset_retained_task_rules r WHERE r.asset_id=a.id AND COALESCE(to_jsonb(r.allowed_tags),'[]'::jsonb)<>'[]'::jsonb)`;
const eligibleEvents=`SELECT e.id FROM events e JOIN projects p ON p.id=e.project_id
 WHERE ${activeEvent} AND ($1::uuid[] IS NULL OR e.id=ANY($1::uuid[]))`;
const materialSources=`
 WITH scope AS (${eligibleEvents}),
 photos AS (
  SELECT 'gallery-'||m.id::text AS id,t.event_id,'photo'::text AS kind,m.entry_name AS title,
   NULL::text AS format,m.asset_id,m.version_id,m.id AS media_id,NULL::text AS body,m.created_at AS ordered_at,
   m.storage_key=v.storage_key AS same_file,m.storage_key,COALESCE(NULLIF(m.size_bytes,0),v.size_bytes) AS source_size
  FROM scope e JOIN tasks t ON t.event_id=e.id JOIN media_library m ON m.task_id=t.id
  JOIN assets a ON a.id=m.asset_id JOIN asset_versions v ON v.id=m.version_id AND v.asset_id=a.id
  WHERE t.deleted_at IS NULL AND ${publicTask('t')} AND m.removed_at IS NULL AND NOT v.gallery_excluded
   AND m.kind='photography' AND m.mime=ANY($2::text[]) AND ${showcaseAsset}
   AND COALESCE(NULLIF(m.size_bytes,0),v.size_bytes)<=$3
 ), associations AS (
  SELECT e.id AS event_id,r.asset_id,false AS is_news FROM scope e JOIN asset_event_relations r ON r.event_id=e.id
  UNION ALL
  SELECT e.id,r.asset_id,COALESCE(t.workspace->>'template_key'='news',false) FROM scope e
  JOIN tasks t ON t.event_id=e.id JOIN asset_task_relations r ON r.task_id=t.id
  WHERE t.deleted_at IS NULL
 ), linked AS (
  SELECT event_id,asset_id,bool_or(is_news) AS is_news FROM associations GROUP BY event_id,asset_id
 ), files AS (
  SELECT 'file-'||v.id::text AS id,l.event_id,
   CASE WHEN v.mime=ANY($2::text[]) THEN 'photo' WHEN named.title ~* '[.]pptx$' THEN 'presentation'
    WHEN l.is_news THEN 'news' ELSE 'document' END AS kind,
   named.title,lower(substring(named.title from '[.]([^.]+)$')) AS format,a.id AS asset_id,v.id AS version_id,
   NULL::uuid AS media_id,NULL::text AS body,v.created_at AS ordered_at,v.storage_key,v.size_bytes AS source_size
  FROM linked l JOIN assets a ON a.id=l.asset_id JOIN asset_versions v ON v.id=a.current_version_id AND v.asset_id=a.id
  CROSS JOIN LATERAL (SELECT COALESCE(v.original_filename,a.title) AS title) named
  WHERE ${showcaseAsset}
   AND v.size_bytes<=$3
   AND ((v.mime=ANY($2::text[]) AND NOT v.gallery_excluded) OR named.title ~* '[.](pptx|pdf|docx|txt|md)$')
   AND NOT EXISTS(SELECT 1 FROM photos p WHERE p.event_id=l.event_id AND p.version_id=v.id AND p.same_file)
 ), news AS (
  SELECT 'news-'||t.id::text AS id,t.event_id,'news'::text AS kind,t.title,NULL::text AS format,
   NULL::uuid AS asset_id,NULL::uuid AS version_id,NULL::uuid AS media_id,left(story.body,20000) AS body,t.updated_at AS ordered_at,
   NULL::text AS storage_key,NULL::bigint AS source_size
  FROM scope e JOIN tasks t ON t.event_id=e.id
  CROSS JOIN LATERAL (
   SELECT btrim(COALESCE((
    SELECT string_agg(c->>'text',chr(10)||chr(10) ORDER BY ordinal)
    FROM jsonb_array_elements(COALESCE(t.workspace->'components','[]'::jsonb)) WITH ORDINALITY AS x(c,ordinal)
    WHERE c->>'type'='text' AND NULLIF(btrim(c->>'text'),'') IS NOT NULL
   ),'')) AS body
  ) story
  WHERE t.deleted_at IS NULL AND t.workspace->>'template_key'='news' AND ${publicTask('t')} AND story.body<>''
 ), materials AS (
  SELECT id,event_id,kind,title,format,asset_id,version_id,media_id,body,ordered_at,storage_key,source_size FROM photos
  UNION ALL SELECT * FROM files
  UNION ALL SELECT * FROM news
 )`;

function brand(){
 const {name,logo_url}=organizationBrand();
 return {name,logo_url};
}
const defaultDraft=():Draft=>({title:brand().name,description:'',department_ids:[],event_ids:[],department_intros:{},event_intros:{}});
const savedDraft=(value:Partial<Draft>):Draft=>{
 const {title,description,department_ids,event_ids,department_intros,event_intros}={...defaultDraft(),...value};
 return {title,description,department_ids,event_ids,department_intros,event_intros};
};
const link=(state:Stored)=>state.token&&state.published_at?{path:'/public/showcase/'+state.token,at:state.published_at}:null;
const summary=(state:Stored,draft=savedDraft(state.draft))=>{
 return {id:state.id,title:draft.title,description:draft.description,departments:draft.department_ids.length,
  activities:draft.event_ids.length,published:link(state),stopped:!!state.token&&!state.published_at,updated_at:state.updated_at,revision:state.revision};
};
const materialKey=(item:Pick<Material,'event_id'|'id'>)=>item.event_id+':'+item.id;

async function checkAccess(actor:Actor){
 requireFeature('showcase');
 await requireOrganizationPermission(actor,'showcase_manage');
}
async function readPoster(id:string,tx:SqlClient=db,lock=false){
 if(!uuid(id))throw new NotFoundException('电子海报不存在');
 const state=await one<Stored>('SELECT * FROM organization_posters WHERE id=$1'+(lock?' FOR UPDATE':''),[id],tx);
 if(!state)throw new NotFoundException('电子海报不存在');
 return state;
}
async function scope(tx:SqlClient,departmentIds:string[]|null,eventIds:string[]|null){
 const [departments,events]=await Promise.all([
  termDepartments(undefined,tx).then(rows=>rows.filter(row=>!departmentIds||departmentIds.includes(row.id)).map(({id,name})=>({id,name})) as Department[]),
  many<Event>(`SELECT e.id,COALESCE(e.canonical_name,'名称待定') AS name,p.name AS project_name,p.owner_org_unit AS department,
   e.time_spec->'date'->>'value' AS date,e.location_spec->>'value' AS location
   FROM events e JOIN projects p ON p.id=e.project_id
   WHERE ${activeEvent} AND ($1::uuid[] IS NULL OR e.id=ANY($1::uuid[]))
   ORDER BY e.time_spec->'date'->>'value' DESC NULLS LAST,e.created_at DESC,e.id`,[eventIds],tx),
 ]);
 return {departments,events};
}

export async function showcaseList(actor:Actor){
 requireFeature('showcase');
 const can_manage=await canAccessOrganizationPermission(actor,'showcase_manage');
 if(!can_manage)await requireOrganizationPermission(actor,'showcase_view');
 if(can_manage){
  const rows=await many<Stored>('SELECT id,draft,revision,published_at,token,updated_at FROM organization_posters ORDER BY updated_at DESC,id');
  return {items:rows.map(row=>summary(row)),can_manage};
 }
 const rows=await many<Stored>(`SELECT id,publication,revision,published_at,token,published_at AS updated_at
  FROM organization_posters WHERE published_at IS NOT NULL AND publication IS NOT NULL ORDER BY published_at DESC,id`);
 return {items:rows.map(row=>summary(row,savedDraft(row.publication!))),can_manage};
}

async function showcaseChoices(){
 const [departments,eligible]=await Promise.all([
  scope(db,null,[]).then(result=>result.departments),
  many<{event_id:string}>(materialSources+' SELECT DISTINCT event_id FROM materials',[null,photoMimes,maxPosterSourceBytes]),
 ]);
 const {events}=eligible.length?await scope(db,[],eligible.map(item=>item.event_id)):{events:[]};
 return {departments,events:events.map(event=>({...event,has_material:true}))};
}

export async function showcaseOptions(actor:Actor){
 await checkAccess(actor);
 return showcaseChoices();
}

export async function showcaseEditor(actor:Actor,id:string){
 await checkAccess(actor);
 const [state,options]=await Promise.all([id==='new'?null:readPoster(id),showcaseChoices()]);
 return {id:state?.id||null,brand:brand(),draft:state?savedDraft(state.draft):defaultDraft(),revision:state?.revision||0,
  published:state?link(state):null,preview_update_needed:!!(state?.published_at&&state.publication?.preview_version!==previewVersion),...options};
}

function validateDraft(input:any):Draft{
 const title=typeof input?.title==='string'?input.title.trim():'';
 const description=typeof input?.description==='string'?input.description.trim():'';
 if(!title||title.length>100||description.length>1200)throw new BadRequestException('请填写标题（最多 100 字）和组织介绍（最多 1200 字）');
 const validateIds=(value:unknown,limit:number)=>{
  if(!Array.isArray(value)||value.length>limit||value.some(id=>!uuid(id)))throw new BadRequestException('所选部门或活动无效');
  return [...new Set<string>(value)];
 };
 const department_ids=validateIds(input.department_ids,30),event_ids=validateIds(input.event_ids,40);
 const intros=(value:unknown,ids:string[])=>{
  if(value===undefined)return {};
  if(!value||typeof value!=='object'||Array.isArray(value))throw new BadRequestException('介绍内容无效');
  const entries=Object.entries(value);
  if(entries.some(([id,text])=>!ids.includes(id)||typeof text!=='string'||text.length>1200))
   throw new BadRequestException('每个部门或活动的介绍最多 1200 字');
  return Object.fromEntries(entries.map(([id,text])=>[id,(text as string).trim()]));
 };
 return {title,description,department_ids,event_ids,department_intros:intros(input.department_intros,department_ids),event_intros:intros(input.event_intros,event_ids)};
}

let renderQueue:Promise<unknown>=Promise.resolve();
function posterRender(source:SourceMaterial){
 const work=renderQueue.then(async()=>{
  if(!source.version_id||!source.storage_key)return undefined;
  const key=`${previewVersion}:${source.id}`;
  const saved=await one<{id:string}>('SELECT id FROM organization_poster_renders WHERE source_key=$1',[key]);
  if(saved)return saved.id;
  const format=source.kind==='photo'?'photo':source.format||'';
  const image=await readObject(source.storage_key).then(bytes=>renderPosterImage(bytes,format,source.title)).catch(()=>null);
  if(!image?.length)return undefined;
  const render=await one<{id:string}>(`INSERT INTO organization_poster_renders(id,version_id,source_key,image)
   SELECT $1,v.id,$3,$4 FROM asset_versions v WHERE v.id=$2
   ON CONFLICT (source_key) DO UPDATE SET source_key=EXCLUDED.source_key RETURNING id`,[randomUUID(),source.version_id,key,image]);
  return render?.id;
 });
 renderQueue=work.catch(()=>{});
 return work;
}

async function compilePoster(draft:Draft){
 const [selection,sources]=await Promise.all([
  scope(db,draft.department_ids,draft.event_ids),
  draft.event_ids.length?many<SourceMaterial>(materialSources+`
   , ranked AS (SELECT *,row_number() OVER(PARTITION BY event_id,kind ORDER BY ordered_at DESC,id) AS priority FROM materials)
   SELECT id,event_id,kind,title,format,asset_id,version_id,media_id,body,storage_key,source_size FROM ranked
   WHERE priority<=CASE WHEN kind='photo' THEN 8 ELSE 3 END ORDER BY ordered_at DESC,id`,[draft.event_ids,photoMimes,maxPosterSourceBytes]):[],
 ]);
 if(selection.departments.length!==draft.department_ids.length||selection.events.length!==draft.event_ids.length)
  throw new ConflictException('部分部门或活动已移除，请重新选择展示范围');
 const materials:Material[]=[];
 for(const source of sources){
  const {id,event_id,title,kind,format,asset_id,version_id,media_id,body}=source;
  if(!asset_id&&body){materials.push({id,event_id,title,kind,body});continue;}
  const render_id=await posterRender(source);
  if(render_id)materials.push({id,event_id,title,kind,format,asset_id,version_id,media_id,render_id});
 }
 const withMaterials=new Set(materials.map(item=>item.event_id));
 const unavailable=selection.events.filter(event=>!withMaterials.has(event.id));
 if(unavailable.length)throw new ConflictException(`这些活动暂无可展示的素材：${unavailable.slice(0,3).map(event=>event.name).join('、')}${unavailable.length>3?'等':''}`);
 return {selection,materials};
}
function displayMaterials(materials:Material[],token?:string):DisplayMaterial[]{
 return materials.flatMap<DisplayMaterial>(item=>{
  if(item.render_id){
   const {render_id:id,event_id,kind}=item;
   const image_url=token?`/api/public/showcase/${token}/preview/${event_id}/${id}`:
    `/api/organization/showcase/preview-images/${id}?event_id=${event_id}`;
   const title=kind==='photo'?item.title:item.title.replace(/\.[^.]+$/,'');
   return [{id,event_id,kind,title,image_url}];
  }
  return item.body&&!item.asset_id?[{id:item.id,event_id:item.event_id,title:item.title,kind:item.kind,body:item.body}]:[];
 });
}

function content(draft:Draft,selection:{departments:Department[];events:Event[]},materials:DisplayMaterial[],cover?:Publication['cover']){
 return {brand:brand(),title:draft.title,description:draft.description,cover:cover||null,
  departments:selection.departments.map(item=>({...item,intro:draft.department_intros[item.id]||''})),
  events:selection.events.map(item=>({...item,intro:draft.event_intros[item.id]||''})),materials};
}

export async function previewShowcase(actor:Actor,body:any){
 await checkAccess(actor);
 const draft=validateDraft(body?.draft);
 const {selection,materials}=await compilePoster(draft);
 return content(draft,selection,displayMaterials(materials));
}

export async function createShowcase(actor:Actor,body:any){
 await checkAccess(actor);
 const source=body?.copy_id===undefined?null:await readPoster(body.copy_id);
 const draft=source?savedDraft(source.draft):validateDraft(body?.draft);
 if(source)draft.title=draft.title.slice(0,95)+'（副本）';
 const publication=!source&&body?.action==='publish'?await publish(draft):null;
 return db.transaction(async tx=>{
  requireFeature('showcase');
  const id=randomUUID();
  const state=await one<Stored>(`INSERT INTO organization_posters(id,draft,publication,token,published_at)
   VALUES($1,$2,$3,$4,CASE WHEN $4::text IS NOT NULL THEN now() ELSE NULL END) RETURNING *`,
   [id,JSON.stringify(draft),publication?JSON.stringify(publication):null,publication?randomBytes(24).toString('hex'):null],tx);
  await audit(tx,actor,source?'showcase_copy':publication?'showcase_publish':'showcase_create','organization_showcase',id,null,source?{copied_from:source.id}:{});
  return summary(state!);
 });
}
async function publish(draft:Draft):Promise<Publication>{
 if(!draft.description&&!draft.department_ids.length&&!draft.event_ids.length)
  throw new BadRequestException('请填写组织介绍或选择要展示的部门、活动');
 const {materials}=await compilePoster(draft);
 return {...draft,materials,preview_version:previewVersion};
}

export async function updateShowcase(actor:Actor,id:string,body:any){
 await checkAccess(actor);
 const action=body?.action;
 if(!['save','publish','unpublish','delete'].includes(action))throw new BadRequestException('宣传页操作无效');
 const draft=action==='save'||action==='publish'?validateDraft(body.draft):null;
 if(action==='publish'&&(await readPoster(id)).revision!==body.expected_revision)throw new ConflictException('宣传页已被修改，请刷新页面');
 const publication=action==='publish'&&draft?await publish(draft):null;
 return db.transaction(async tx=>{
  requireFeature('showcase');
  const state=await readPoster(id,tx,true);
  if(state.revision!==body.expected_revision)throw new ConflictException('宣传页已被修改，请刷新页面');
  if(action==='delete'){
   await tx.query('DELETE FROM organization_posters WHERE id=$1',[id]);
   await audit(tx,actor,'showcase_delete','organization_showcase',id,null,{revision:state.revision});
   return {id,deleted:true};
  }
  let updated:Stored|null;
  if(action==='unpublish'){
   updated=await one<Stored>('UPDATE organization_posters SET published_at=NULL,revision=revision+1,updated_at=now() WHERE id=$1 RETURNING *',[id],tx);
  }else{
   updated=publication?await one<Stored>(`UPDATE organization_posters SET draft=$2,publication=$3,token=COALESCE(token,$4),
    published_at=now(),revision=revision+1,updated_at=now() WHERE id=$1 RETURNING *`,
    [id,JSON.stringify(draft),JSON.stringify(publication),randomBytes(24).toString('hex')],tx):
    await one<Stored>('UPDATE organization_posters SET draft=$2,revision=revision+1,updated_at=now() WHERE id=$1 RETURNING *',[id,JSON.stringify(draft)],tx);
  }
  await audit(tx,actor,'showcase_'+action,'organization_showcase',id,null,{revision:updated!.revision});
  return summary(updated!);
 });
}

async function publishedState(token:string,actor:Actor){
 if(!/^[a-f0-9]{48}$/.test(token)||!featureSettings().showcase)throw new NotFoundException('宣传页未发布或已撤下');
 const state=await one<Stored>('SELECT publication,published_at FROM organization_posters WHERE token=$1 AND published_at IS NOT NULL',[token]);
 if(!state?.publication)throw new NotFoundException('宣传页未发布或已撤下');
 await requireOrganizationPermission(actor,'showcase_view');
 return {publication:state.publication,at:state.published_at};
}

async function liveKeys(items:Material[]){
 if(!items.length)return new Set<string>();
 const refs=items.map(({id,event_id,kind,asset_id,version_id,media_id,render_id})=>({id,event_id,kind,asset_id,version_id,media_id,render_id}));
 const rows=await many<{id:string;event_id:string}>(`SELECT s.id,s.event_id
  FROM jsonb_to_recordset($1::jsonb) AS s(id text,event_id uuid,kind text,asset_id uuid,version_id uuid,media_id uuid,render_id uuid)
  LEFT JOIN assets a ON a.id=s.asset_id LEFT JOIN asset_versions v ON v.id=s.version_id AND v.asset_id=a.id
  LEFT JOIN organization_poster_renders img ON img.id=s.render_id AND img.version_id=v.id
  WHERE (s.asset_id IS NULL AND EXISTS(SELECT 1 FROM tasks t WHERE t.event_id=s.event_id AND 'news-'||t.id::text=s.id
     AND t.deleted_at IS NULL AND ${publicTask('t')}))
   OR (img.id IS NOT NULL AND ${showcaseAsset} AND (s.kind<>'photo' OR NOT v.gallery_excluded) AND (
    (s.media_id IS NOT NULL AND EXISTS(SELECT 1 FROM media_library m JOIN tasks t ON t.id=m.task_id
      WHERE m.id=s.media_id AND m.asset_id=a.id AND m.version_id=v.id AND m.removed_at IS NULL AND t.event_id=s.event_id AND t.deleted_at IS NULL AND ${publicTask('t')}))
    OR (s.media_id IS NULL AND (
     EXISTS(SELECT 1 FROM asset_event_relations r WHERE r.asset_id=a.id AND r.event_id=s.event_id)
     OR EXISTS(SELECT 1 FROM asset_task_relations r JOIN tasks t ON t.id=r.task_id WHERE r.asset_id=a.id AND t.event_id=s.event_id AND t.deleted_at IS NULL)
    ))
   ))`,[JSON.stringify(refs)]);
 return new Set(rows.map(materialKey));
}

export async function publicShowcase(token:string,actor:Actor=visitor){
 const {publication,at}=await publishedState(token,actor);
 const requires_sign_in=!await canAccessOrganizationPermission(visitor,'showcase_view');
 const draft=savedDraft(publication);
 const selection=await scope(db,draft.department_ids,draft.event_ids);
 const visible=new Set(selection.events.map(event=>event.id));
 const candidates=publication.materials.filter(item=>visible.has(item.event_id));
 const keys=await liveKeys(candidates);
 const items=candidates.filter(item=>keys.has(materialKey(item)));
 const materials=displayMaterials(items,token);
 const eventsWithMaterials=new Set(materials.map(item=>item.event_id));
 const originalCover=publication.cover&&items.find(item=>materialKey(item)===materialKey(publication.cover!));
 const cover=originalCover?.render_id?{id:originalCover.render_id,event_id:originalCover.event_id}:null;
 return {...content(draft,{...selection,events:selection.events.filter(event=>eventsWithMaterials.has(event.id)||
  publication.preview_version!==previewVersion&&!!draft.event_intros[event.id])},materials,cover),published_at:at,requires_sign_in};
}

async function renderImage(id:string,eventIds?:string[]){
 if(!uuid(id))throw new NotFoundException('宣传图不可用');
 const result=await one<{image:Uint8Array}>(eventIds!==undefined?
  materialSources+` SELECT img.image FROM organization_poster_renders img JOIN materials m ON m.version_id=img.version_id
   AND img.source_key=$5||':'||m.id WHERE img.id=$4 LIMIT 1`:
  'SELECT image FROM organization_poster_renders WHERE id=$1',
  eventIds!==undefined?[eventIds.length?eventIds:null,photoMimes,maxPosterSourceBytes,id,String(previewVersion)]:[id]);
 if(!result)throw new NotFoundException('宣传图不可用');
 return Buffer.from(result.image);
}

export async function draftShowcaseImage(actor:Actor,id:string,eventId?:string){
 await checkAccess(actor);
 if(eventId!==undefined&&!uuid(eventId))throw new NotFoundException('宣传图不可用');
 return renderImage(id,eventId?[eventId]:[]);
}

export async function publicShowcaseImage(token:string,eventId:string,id:string,actor:Actor=visitor){
 const {publication}=await publishedState(token,actor);
 const item=publication.materials.find(choice=>choice.render_id===id&&choice.event_id===eventId);
 if(!item?.asset_id||!(await scope(db,[],[eventId])).events.length||!(await liveKeys([item])).size)
  throw new NotFoundException('素材不可用');
 return renderImage(id);
}
