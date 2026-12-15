import {BadRequestException,ForbiddenException,HttpException,NotFoundException,ServiceUnavailableException} from '@nestjs/common';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {db,many,one,SqlClient} from './db';
import {managedOrganization,requireBridge} from './deployed-organization';
import {Actor,anonymousActor,requireRole} from './security';
import {createEvent,createTask,reorderEvents,saveEventAgenda,updateEvent,updateProject,updateTask} from './work';
import {aiUsage} from './ai-provider';
import {validateTime} from './task-features';
import {taskPreset,availableTaskPresets} from './task-catalog';
import {taskStateKeys as states} from '../../../packages/organization-assembly/catalog.cjs';
import {featureSettings} from './feature-settings';
import {listWorkdays,setWorkday} from './assistance';
import {withSemester} from './semesters';
import {eventDeadlines,saveEventDeadlines} from './event-deadlines';
import {departmentNames} from './departments';
import {notificationChannelOverview} from './notification-channels';
import {sharedWechatEvent} from './wechat-notifications';
import {inspectWechatChannel} from './wechat-official';
import {scopeAssets,sharedWorkspaceOperation} from './shared-workspace-operations';

const uuid=(value:unknown):value is string=>typeof value==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
const privateTask="COALESCE(t.workspace->'allowed_tags','[]'::jsonb)='[]'::jsonb";

async function sendBroker(body:any,actor?:Actor) {
  const origin=process.env.ORG_DEPLOYMENT_ORIGIN;
  if(!managedOrganization||!origin)throw new NotFoundException('未启用组织共享');
  let result:Response;
  try{result=await fetch(origin+'/api/broker',{
    method:'POST',headers:{'content-type':'application/json','x-organization-bridge':process.env.ORG_BRIDGE_SECRET!},
    body:JSON.stringify({organization:process.env.ORG_ID,
      ...(actor?{actor:{id:actor.id,name:actor.display_name,role:actor.role}}:{}),request:body}),
    redirect:'error',signal:AbortSignal.timeout(15000),
  });}catch{throw new ServiceUnavailableException('部署平台暂不可用');}
  const data=await result.json();
  if(!result.ok)throw new HttpException(data.message||'共享操作失败',result.status);
  return data;
}
export function brokerRequest(actor:Actor,body:any){
  if(actor.anonymous)throw new ForbiddenException('请先登录');
  if(body?.action==='public_project')throw new BadRequestException('请使用公开链接');
  return sendBroker(body,actor);
}
export function publicSharedProject(code:string,workspaceView=false){
  return sendBroker({action:'public_project',code,workspace_view:workspaceView});
}
export function activityShareLinkStatus(code:string){
  return sendBroker({action:'event_link_status',code});
}

async function shareProject(id:string,tx:SqlClient=db,lock=false){
  const project=await one<any>(`SELECT id,name,status,version,semester_year,semester_season,completion_override,owner_org_unit FROM projects WHERE id=$1 AND deleted_at IS NULL
    AND system_key IS NULL ${lock?'FOR UPDATE':''}`,[id],tx);
  if(!project)throw new NotFoundException('共享项目已移除或不存在');
  return withSemester(project);
}

async function scopedEvent(projectId:string,eventId:unknown,tx:SqlClient=db){
  if(eventId==null)return null;
  if(!uuid(eventId))throw new BadRequestException('共享活动无效');
  const event=await one<{id:string;canonical_name:string|null}>(`SELECT id,canonical_name FROM events
    WHERE id=$1 AND project_id=$2 AND deleted_at IS NULL`,[eventId,projectId],tx);
  if(!event)throw new NotFoundException('共享活动已移除或不属于此项目');
  return event;
}

async function workspaceShares(targets:any){
  if(!Array.isArray(targets)||targets.length>500||targets.some(item=>!uuid(item?.grant)||!uuid(item?.project_id)||item.event_id!=null&&!uuid(item.event_id)))
    throw new BadRequestException('共享项目无效');
  const eventIds=targets.filter(target=>target.event_id).map(target=>target.event_id);
  const moved=await many<{id:string;project_id:string;previous_workspace_project_id:string}>(`
    SELECT id,project_id,previous_workspace_project_id FROM events
    WHERE id=ANY($1::uuid[]) AND deleted_at IS NULL AND previous_workspace_project_id IS NOT NULL`,[eventIds]);
  const movedById=new Map(moved.map(event=>[event.id,event]));
  const resolved=targets.map(target=>{
    const event=movedById.get(target.event_id);
    return event&&event.previous_workspace_project_id===target.project_id?{...target,project_id:event.project_id}:target;
  });
  const projects=await many<any>(`SELECT id,name,status,version,semester_year,semester_season,completion_override,owner_org_unit FROM projects
    WHERE id=ANY($1::uuid[]) AND deleted_at IS NULL AND system_key IS NULL`,
    [[...new Set(resolved.map(item=>item.project_id))]]);
  const settings=featureSettings();
  const events=(await many<any>(`SELECT id,project_id,canonical_name,event_type,time_spec FROM events
    WHERE project_id=ANY($1::uuid[]) AND deleted_at IS NULL ORDER BY sort_order NULLS LAST,created_at,id`,[projects.map(project=>project.id)]))
    .map(event=>({...event,time_spec:publicTime(event.time_spec,settings.workspace_mode==='two_level')}));
  const byProject=new Map(projects.map(project=>[project.id,withSemester(project)]));
  return resolved.flatMap(target=>{
    const project=byProject.get(target.project_id);
    if(!project)return [];
    const nodes=events.filter(event=>event.project_id===project.id&&(!target.event_id||event.id===target.event_id));
    return target.event_id&&!nodes.length?[]:[{grant:target.grant,project,events:nodes}];
  });
}

function publicTime(spec:any,singleDate:boolean){
  return {date:{value:spec?.date?.value||'',certainty:spec?.date?.certainty},
    ...(singleDate?{}:{end_date:{value:spec?.end_date?.value||'',certainty:spec?.end_date?.certainty}}),
    time_of_day:{start:spec?.time_of_day?.start||'',end:spec?.time_of_day?.end||''}};
}

const visibleComponents=(task:any,showText:boolean)=>(task.workspace?.components||[]).filter((item:any)=>
  ['date','time','datetime'].includes(item.type)||showText&&['text','check'].includes(item.type)).map((item:any)=>({
    id:item.id,label:item.label,type:item.type,state:item.state,
    ...(['text','check'].includes(item.type)?{text:item.text??''}:{time_spec:publicTime(item.time_spec,false)}),
  }));

function scopedTime(spec:any,single:boolean){
  const result=publicTime(spec,single);
  return {...result,time_of_day:{...result.time_of_day,certainty:spec?.time_of_day?.certainty}};
}

async function snapshot(id:string,showText:boolean,editable:boolean,eventId:string|null,workspaceView:boolean,fullAccess=false){
  return db.transaction(async tx=>{
    const project=await shareProject(id,tx,true);
    await scopedEvent(id,eventId,tx);
    const settings=featureSettings();
    const storedEvents=await many<any>(`SELECT id,canonical_name,event_type,status,time_spec,location_spec->>'value' AS location,version
      ${workspaceView?',name_tentative,location_spec->>\'certainty\' AS location_certainty':''} FROM events WHERE project_id=$1
      AND deleted_at IS NULL AND ($2::uuid IS NULL OR id=$2) ORDER BY sort_order NULLS LAST,created_at,id`,[id,eventId],tx);
    const single= settings.workspace_mode==='two_level';
    const agenda=workspaceView?await many<any>(`SELECT id,event_id,title,sequence,start_time_of_day,CASE WHEN $2::boolean THEN notes END AS notes
      FROM event_agenda_items WHERE event_id=ANY($1::uuid[]) AND deleted_at IS NULL ORDER BY sequence,id`,[storedEvents.map(row=>row.id),showText],tx):[];
    const events=storedEvents.map(row=>{
      const {location_certainty,...event}=row;
      return {...event,time_spec:workspaceView?scopedTime(event.time_spec,single):publicTime(event.time_spec,single),
        ...(workspaceView?{location_spec:{value:event.location,certainty:location_certainty},agenda:agenda.filter(item=>item.event_id===event.id)}:{})};
    });
    const storedTasks=await many<any>(`SELECT t.id,t.event_id,t.title,t.version,t.workspace->>'state' AS state,
      COALESCE(t.deadline_spec->>'effective_date',t.deadline_spec->'date'->>'value') AS deadline,
      CASE WHEN $2::boolean THEN COALESCE((SELECT jsonb_agg(jsonb_build_object('id',c->>'id','label',c->>'label','text',c->>'text') ORDER BY seq)
        FROM jsonb_array_elements(COALESCE(t.workspace->'components','[]'::jsonb)) WITH ORDINALITY AS component(c,seq)
        WHERE c->>'type' IN ('text','check')),'[]'::jsonb) ELSE '[]'::jsonb END AS notes
      ${workspaceView?',t.workspace,t.deadline_spec,w.current_state AS workflow_state,CASE WHEN $2::boolean THEN t.notes END AS description':''}
      FROM tasks t LEFT JOIN events e ON e.id=t.event_id
      ${workspaceView?'LEFT JOIN workflow_instances w ON w.task_id=t.id':''}
      WHERE t.project_id=$1 AND t.deleted_at IS NULL AND (t.event_id IS NULL OR e.deleted_at IS NULL) AND ($4::boolean OR ${privateTask})
        AND ($3::uuid IS NULL OR t.event_id=$3)
      ORDER BY t.created_at,t.id`,[id,showText,eventId,fullAccess],tx);
    const tasks=workspaceView?storedTasks.map(({workspace,deadline_spec,...task})=>({...task,workspace:{
      state:task.state,template_key:workspace?.template_key,category:workspace?.category,
      ...(fullAccess?{assignee_ids:workspace?.assignee_ids||[]}:{}),
      components:visibleComponents({workspace},showText),
    },deadline_spec:deadline_spec?{mode:deadline_spec.mode,date:{value:deadline_spec.date?.value,certainty:deadline_spec.date?.certainty},offset_days:deadline_spec.offset_days,
      effective_date:deadline_spec.effective_date,certainty:deadline_spec.certainty}:undefined})):storedTasks;
    const templates=editable?availableTaskPresets(settings.documents)
      .map(({key,name,category,group})=>({key,name,category,...(workspaceView?{group}:{})})):[];
    return {project,events,tasks,templates,single_date:single,...(workspaceView?{workspace_view:true,editable,show_text:showText,
      full_access:fullAccess,display:{event_people:settings.event_people,event_materials:settings.event_materials,component_status:settings.component_status,component_assignees:settings.component_assignees,
        review:settings.review,documents:settings.documents,task_card_mode:settings.task_card_mode}}:{})};
  });
}

async function contributor(body:any,tx:SqlClient):Promise<Actor>{
  if(!uuid(body.origin_organization)||!uuid(body.origin_account)||typeof body.actor_name!=='string'||typeof body.organization_name!=='string')
    throw new BadRequestException('跨组织操作者无效');
  // A tombstoned account provides stable audit attribution and cannot log in or appear in the directory.
  const name=`${body.actor_name.slice(0,80)}（${body.organization_name.slice(0,80)}）`;
  await tx.query('LOCK TABLE deployment_members IN SHARE ROW EXCLUSIVE MODE');
  let member=await one<{account_id:string}>('SELECT account_id FROM deployment_members WHERE origin_organization=$1 AND origin_account=$2',[body.origin_organization,body.origin_account],tx);
  if(!member){
    const id=randomUUID();
    await tx.query("INSERT INTO accounts(id,username,password_hash,role,display_name,identity,deleted_at,purged_at) VALUES($1,$2,'!','staff',$3,'外部协作者',now(),now())",[id,'federated:'+id,name]);
    await tx.query('INSERT INTO deployment_members(origin_organization,origin_account,account_id) VALUES($1,$2,$3)',[body.origin_organization,body.origin_account,id]);
    member={account_id:id};
  }
  return {id:member.account_id,username:'',display_name:name,org_unit:null,role:body.full_access===true?'admin':'staff',identity:'外部协作者',
   ...(body.full_access===true?{shared_scope:{project:body.project_id,event:body.event_id??null}}:{})};
}

const certainty=z.enum(['unknown','tentative','confirmed']);
const day=z.object({value:z.string().max(10).nullish(),certainty:certainty.optional()}).strict();
const time=z.object({date:day.optional(),end_date:day.optional(),time_of_day:z.object({
  start:z.string().max(5).nullish(),end:z.string().max(5).nullish(),certainty:certainty.optional(),
}).strict().optional(),timezone:z.literal('Asia/Shanghai').optional()}).strict();
const eventFields=z.object({canonical_name:z.string().trim().max(180).nullish(),name_tentative:z.boolean().optional(),
  event_type:z.string().min(1).max(80).optional(),time_spec:time.optional(),
  location_spec:z.object({value:z.string().trim().max(300).nullish(),certainty:certainty.optional()}).strict().optional(),
}).strict();
const taskState=z.enum(['todo','in_progress','done','not_needed']);
const deadlineFields=z.object({mode:z.enum(['event','relative','absolute','previous_workday']),date:day.optional(),offset_days:z.number().int().min(-3660).max(3660).optional()}).strict();
const taskFields=z.object({title:z.string().trim().min(1).max(180).optional(),status:taskState.optional(),notes:z.string().max(100000).optional(),deadline_spec:deadlineFields.optional(),
  components:z.array(z.object({id:z.string().min(1).max(120),label:z.string().trim().min(1).max(120).optional(),state:taskState.optional(),text:z.string().max(100000).optional(),time_spec:time.optional()}).strict()).max(100).optional(),
  event_location_spec:eventFields.shape.location_spec,event_time_spec:time.optional(),event_expected_version:z.number().int().positive().optional(),
}).strict();
const agendaFields=z.object({items:z.array(z.object({id:z.string().uuid().optional(),title:z.string().max(300),start_time_of_day:z.string().max(5).nullish(),notes:z.string().max(8000).nullish()}).strict()).max(200)}).strict();
const orderFields=z.object({expected_order:z.array(z.string().uuid()).max(1000),event_ids:z.array(z.string().uuid()).max(1000)}).strict();

function sharedFields<T>(schema:z.ZodType<T>,value:unknown):T{
  const result=schema.safeParse(value);
  if(!result.success)throw new BadRequestException('请检查共享内容的名称、时间或编辑字段');
  return result.data;
}

async function scopedTask(taskId:string,projectId:string,eventId:string|null,tx:SqlClient,full=false){
  // Lock the parent before the task, matching the normal workspace update.
  await tx.query('SELECT e.id FROM events e JOIN tasks t ON t.event_id=e.id WHERE t.id=$1 AND t.project_id=$2 AND ($3::uuid IS NULL OR e.id=$3) FOR UPDATE OF e',[taskId,projectId,eventId]);
  const task=await one<any>(`SELECT t.id,t.workspace FROM tasks t LEFT JOIN events e ON e.id=t.event_id
    WHERE t.id=$1 AND t.project_id=$2 AND t.deleted_at IS NULL AND (t.event_id IS NULL OR e.deleted_at IS NULL)
    AND ($4::boolean OR ${privateTask}) AND ($3::uuid IS NULL OR t.event_id=$3) FOR UPDATE OF t`,[taskId,projectId,eventId,full],tx);
  if(!task)throw new NotFoundException('该任务不在共享范围内');
  return task;
}

async function changeWorkspace(body:any){
  const {project_id:projectId,event_id:eventId=null,change:edit}=body;
  return db.transaction(async tx=>{
    await shareProject(projectId,tx,true);
    await scopedEvent(projectId,eventId,tx);
    const actor=await contributor(body,tx),expected_version=edit.version;
    if(['event','agenda','deadlines'].includes(edit.kind)){
      if(eventId&&edit.id!==eventId)throw new ForbiddenException('只能编辑已共享的活动');
      await scopedEvent(projectId,edit.id,tx);
      if(edit.kind==='event'){
        const result=await updateEvent(actor,edit.id,{...sharedFields(eventFields,edit.update),expected_version},tx);
        return {version:result.version};
      }
      if(edit.kind==='deadlines')return saveEventDeadlines(actor,edit.id,edit.update,tx,{onlyEvent:!!eventId});
      if(!body.show_text)throw new ForbiddenException('未授权编辑活动流程');
      const {items}=sharedFields(agendaFields,edit.update);
      const result=await saveEventAgenda(actor,edit.id,{items,expected_version},tx);
      return {version:result.version,items:result.items.map(({id,title,start_time_of_day,notes,sequence})=>({id,title,start_time_of_day,notes,sequence}))};
    }
    if(edit.kind==='order'){
      if(eventId||edit.id!==projectId)throw new ForbiddenException('只能排序已共享的完整项目');
      return reorderEvents(actor,projectId,sharedFields(orderFields,edit.update),tx,true);
    }
    if(edit.kind!=='task')throw new BadRequestException('此共享编辑操作无效');
    const task=await scopedTask(edit.id,projectId,eventId,tx,body.full_access===true);
    if(body.full_access===true){
      const fields=edit.update;
      if(!fields||typeof fields!=='object'||Array.isArray(fields)||Object.keys(fields).some(key=>
        !['title','notes','workspace','deadline_spec','event_time_spec','event_location_spec','event_expected_version','assignee_account_id'].includes(key)))
        throw new BadRequestException('任务编辑字段无效');
      const referenced=(workspace:any)=>(Array.isArray(workspace?.components)?workspace.components:[]).flatMap((item:any)=>
        [...(Array.isArray(item?.asset_ids)?item.asset_ids:[]),
          ...(Array.isArray(item?.items)?item.items.flatMap((row:any)=>Array.isArray(row?.asset_ids)?row.asset_ids:[]):[])]);
      const existing=new Set(referenced(task.workspace));
      const added=referenced(fields.workspace).filter((id:string)=>!existing.has(id));
      if(added.length){
        const allowed=new Set((await scopeAssets(actor,projectId,eventId,tx)).map(row=>row.id));
        if(added.some((id:string)=>!allowed.has(id)))throw new ForbiddenException('参考文件须在共享资料范围内');
      }
      const result=await updateTask(actor,edit.id,{...fields,expected_version},tx);
      return {version:result.version};
    }
    const {status,components,deadline_spec,...fields}=sharedFields(taskFields,edit.update);
    const visibleIds=new Set(visibleComponents(task,body.show_text===true).map((item:any)=>item.id));
    const edits=new Map(components?.map(item=>[item.id,item])||[]);
    if(edits.size!== (components?.length||0)||[...edits.keys()].some(id=>!visibleIds.has(id))||!body.show_text&&fields.notes!==undefined)
      throw new ForbiddenException('该文字或组件不在共享范围内');
    const workspace:any={...(status?{state:status}:{})};
    if(components?.length)workspace.components=(task.workspace.components||[]).map((item:any)=>{
      const update=edits.get(item.id);
      if(!update)return item;
      if(update.text!==undefined&&!['text','check'].includes(item.type)||update.time_spec!==undefined&&!['date','time','datetime'].includes(item.type))
        throw new BadRequestException('组件字段无效');
      validateTime(update.time_spec);
      return {...item,...update};
    });
    if(deadline_spec?.date)validateTime({date:deadline_spec.date});
    const result=await updateTask(actor,edit.id,{...fields,expected_version,
      ...(Object.keys(workspace).length?{workspace}:{}),...(deadline_spec?{deadline_spec:{...deadline_spec,manual:true,source:'manual'}}:{})},tx);
    return {version:result.version};
  });
}

async function change(body:any){
  const {project_id:id,event_id:eventId=null,change:edit}=body;
  if(!uuid(edit?.id)||!Number.isInteger(edit.version)||edit.version<1)throw new BadRequestException('请选择有效对象并刷新版本');
  if(edit.update!==undefined)return changeWorkspace(body);
  const acceptedFields:Record<string,string[]>={project:['name'],event:['canonical_name','date','end_date','start','end','location'],
    task:['title','state','deadline'],text:['component_id','text']};
  if(typeof edit.kind!=='string'||!Object.hasOwn(acceptedFields,edit.kind)||!edit.fields||typeof edit.fields!=='object'||
    Object.keys(edit.fields).length===0||Object.keys(edit.fields).some(field=>!acceptedFields[edit.kind].includes(field)))
    throw new BadRequestException('共享入口不支持这些字段');
  if(Object.entries(edit.fields).some(([key,value])=>typeof value!=='string'||(key==='text'
    ?value.length>100000||/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value):value.length>180||/[\x00-\x1f]/.test(value))))
    throw new BadRequestException('输入无效');
  const fields=edit.fields;
  if(edit.kind==='text'&&(!body.show_text||!fields.component_id||typeof fields.text!=='string'))throw new ForbiddenException('未授权编辑任务正文');
  const title=fields.name??fields.canonical_name??fields.title;
  if(title!==undefined&&!title.trim())throw new BadRequestException('名称不能为空');
  if(fields.state!==undefined&&!states.includes(fields.state))throw new BadRequestException('任务状态无效');
  if(fields.deadline)validateTime({date:{value:fields.deadline}});
  return db.transaction(async tx=>{
    await shareProject(id,tx,true);
    await scopedEvent(id,eventId,tx);
    if(eventId&&(edit.kind==='project'||edit.kind==='event'&&edit.id!==eventId))throw new ForbiddenException('只能编辑已共享的活动');
    const actor=await contributor(body,tx);
    if(edit.kind==='project'&&edit.id===id)await updateProject(actor,id,{expected_version:edit.version,name:fields.name.trim()},tx);
    else if(edit.kind==='event'){
      const event=await one<any>('SELECT id,time_spec,version FROM events WHERE id=$1 AND project_id=$2 AND deleted_at IS NULL FOR UPDATE',[edit.id,id],tx);
      if(!event)throw new NotFoundException('该活动不在共享范围内');
      const next:any={expected_version:edit.version};
      if(fields.canonical_name!==undefined)next.canonical_name=fields.canonical_name.trim();
      if(fields.location!==undefined)next.location_spec={value:fields.location.trim()||null,certainty:fields.location.trim()?'confirmed':'unknown'};
      if(['date','end_date','start','end'].some(key=>key in fields)){
        const time={...event.time_spec};
        if(fields.date!==undefined)time.date={...time.date,value:fields.date||null,certainty:fields.date?'confirmed':'unknown'};
        if(fields.end_date!==undefined)time.end_date={...time.end_date,value:fields.end_date||null,certainty:fields.end_date?'confirmed':'unknown'};
        if(fields.start!==undefined||fields.end!==undefined)time.time_of_day={...time.time_of_day,
          start:fields.start===undefined?time.time_of_day?.start:fields.start||null,end:fields.end===undefined?time.time_of_day?.end:fields.end||null};
        next.time_spec=time;
      }
      await updateEvent(actor,edit.id,next,tx);
    }else if(edit.kind==='task'||edit.kind==='text'){
      const task=await scopedTask(edit.id,id,eventId,tx);
      const update:any={expected_version:edit.version,...(fields.title===undefined?{}:{title:fields.title.trim()}),
        ...(fields.state===undefined?{}:{workspace:{state:fields.state}}),
        ...(fields.deadline===undefined?{}:{deadline_spec:{mode:'absolute',date:{value:fields.deadline||null,certainty:fields.deadline?'confirmed':'unknown'},manual:true}})};
      if(edit.kind==='text'){
        const components=task.workspace?.components||[];
        if(!components.some((c:any)=>c.id===fields.component_id&&['text','check'].includes(c.type)))
          throw new NotFoundException('文字组件已移除或不可共享');
        update.workspace={components:components.map((c:any)=>c.id===fields.component_id?{...c,text:fields.text}:c)};
      }
      await updateTask(actor,edit.id,update,tx);
    }else throw new NotFoundException('该项目不在共享范围内');
    return {updated:true};
  });
}

async function add(body:any){
  const {project_id:id,event_id:eventId=null,addition}=body;
  const name=typeof addition?.name==='string'?addition.name.trim():'';
  if(!name||name.length>180||/[\x00-\x1f]/.test(name)||!uuid(addition.request_id))
    throw new BadRequestException('请填写名称和有效的操作编号');
  return db.transaction(async tx=>{
    await shareProject(id,tx,true);
    await scopedEvent(id,eventId,tx);
    if(eventId&&(addition.kind!=='task'||addition.event_id!==eventId))throw new ForbiddenException('只能向已共享的活动添加任务');
    if(!uuid(body.grant))throw new BadRequestException('无效的共享授权');
    const keys=[body.grant,addition.request_id,body.origin_organization,body.origin_account];
    const prior=await one<{result_id:string}>(`SELECT result_id FROM deployment_creations
      WHERE grant_id=$1 AND request_id=$2 AND origin_organization=$3 AND origin_account=$4`,keys,tx);
    if(prior)return {id:prior.result_id,replayed:true};
    const actor=await contributor(body,tx);
    let result;
    if(addition.kind==='event'){
      if(!['offline_activity','online_activity','milestone'].includes(addition.event_type))throw new BadRequestException('活动类型无效');
      const initial=addition.settings===undefined?{}:sharedFields(eventFields.extend({insert_before_event_id:z.string().uuid().nullish(),task_preset:z.enum(['offline','online','none']).optional()}),addition.settings);
      result=await createEvent(actor,{project_id:id,canonical_name:name,event_type:addition.event_type,...initial},tx);
    }else if(addition.kind==='task'){
      if(addition.event_id&&!uuid(addition.event_id))throw new BadRequestException('活动无效');
      if(addition.event_id&&!await one('SELECT id FROM events WHERE id=$1 AND project_id=$2 AND deleted_at IS NULL FOR UPDATE',[addition.event_id,id],tx))
        throw new NotFoundException('该活动不在共享范围内');
      if(!taskPreset(addition.template_key))throw new BadRequestException('请选择现有任务模板');
      result=await createTask(actor,{project_id:id,event_id:addition.event_id||null,title:name,template_key:addition.template_key},tx);
    }else throw new BadRequestException('只可新增共享活动和任务');
    await tx.query('INSERT INTO deployment_creations(grant_id,request_id,origin_organization,origin_account,result_id) VALUES($1,$2,$3,$4,$5)',
      [...keys,result.id]);
    return {id:result.id};
  });
}

export async function internalDeployment(key:unknown,body:any){
  requireBridge(key);
  if(body?.action==='wechat-shared-event')return sharedWechatEvent(body);
  if(body?.action==='notification-deliveries')return notificationChannelOverview();
  if(body?.action==='notification-channel-check')return inspectWechatChannel(body.channel);
  if(body?.action==='permission-departments'){
    return (await departmentNames()).map(({id,name})=>({id,name}));
  }
  if(body?.action==='stats'){
    return {
      ...(await one(`SELECT (SELECT count(*)::int FROM accounts WHERE deleted_at IS NULL) AS accounts,
        (SELECT count(*)::int FROM projects WHERE deleted_at IS NULL AND system_key IS NULL) AS projects,
        ((SELECT COALESCE(sum(size_bytes),0) FROM asset_versions)+(SELECT COALESCE(sum(size_bytes),0) FROM media_library))::text AS stored_bytes,
        (SELECT COALESCE(sum(total_tokens),0)::text FROM ai_token_usage) AS tokens,
        EXISTS(SELECT 1 FROM deployment_activation) AS activated`)),
    };
  }
  if(body?.action==='audit')return many('SELECT id,actor_id,action,entity_type,entity_id,created_at FROM audit_logs ORDER BY created_at DESC,id DESC LIMIT 50');
  if(body?.action==='usage')return aiUsage({id:'',username:'',display_name:'',role:'admin',org_unit:null});
  if(body?.action==='workdays')return listWorkdays();
  if(body?.action==='set_workday')return setWorkday(null,body);
  if(body?.action==='workspace_shares')return workspaceShares(body.targets);
  if(body?.action==='members'){
    const ids=body.ids;
    if(!Array.isArray(ids)||ids.length>250||ids.some(id=>!uuid(id)))throw new BadRequestException('指定人员无效');
    return many('SELECT id FROM accounts WHERE id=ANY($1::uuid[]) AND deleted_at IS NULL',[ids]);
  }
  if(!uuid(body?.project_id))throw new BadRequestException('项目无效');
  if(body.event_id!=null){
    if(!uuid(body.event_id))throw new BadRequestException('共享活动无效');
    const moved=await one<{project_id:string}>(`SELECT project_id FROM events
      WHERE id=$1 AND previous_workspace_project_id=$2 AND deleted_at IS NULL`,[body.event_id,body.project_id]);
    if(moved)body={...body,project_id:moved.project_id};
  }
  if(body.action==='inspect'){
    const project=await shareProject(body.project_id);
    const event=await scopedEvent(project.id,body.event_id);
    return event?{...project,event_name:event.canonical_name||'名称待定'}:project;
  }
  if(body.action==='snapshot')return snapshot(body.project_id,body.show_text===true,body.editable===true,body.event_id??null,body.workspace_view===true,body.full_access===true&&body.editable===true);
  if(body.action==='deadlines'){
    if(!uuid(body.deadline_event))throw new BadRequestException('请选择共享活动');
    await shareProject(body.project_id);
    if(body.event_id&&body.event_id!==body.deadline_event)throw new ForbiddenException('只能查看已共享的活动');
    await scopedEvent(body.project_id,body.deadline_event);
    return eventDeadlines({...anonymousActor(),...(body.full_access?{role:'admin' as const}:{} )},body.deadline_event,body.redundancy,{onlyEvent:!!body.event_id});
  }
  if(body.action==='change')return change(body);
  if(body.action==='add')return add(body);
  if(body.action==='workspace_operation'&&body.full_access===true){
    await shareProject(body.project_id);
    await scopedEvent(body.project_id,body.event_id??null);
    const actor=await db.transaction(tx=>contributor(body,tx));
    return sharedWorkspaceOperation(actor,{project:body.project_id,event:body.event_id??null,grant:body.grant},body.operation);
  }
  throw new BadRequestException('未知部署操作');
}
