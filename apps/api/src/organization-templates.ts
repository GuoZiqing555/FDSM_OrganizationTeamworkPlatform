import {isTemplateComponent} from '../../../packages/organization-assembly/catalog.cjs';
import {BadRequestException,ConflictException,NotFoundException} from '@nestjs/common';
import {createHash,randomUUID} from 'node:crypto';
import {db,many,one,type SqlClient} from './db';
import {requireFeature} from './feature-settings';
import {audit,requireRole,type Actor} from './security';
import {semesterFields,withSemester} from './semesters';
import {taskPreset,eventTaskKeys} from './task-catalog';
import {taskConfig,validateTaskBinding,validateWorkspace} from './task-features';
import {createEvent,createProject,saveEventAgenda} from './work';
import {addTemplateTasks,withTemplateTransaction,type Component,type TaskDefinition} from './template-runtime';

type EventType='milestone'|'offline_activity'|'online_activity';
type EventDefinition={id:string;name:string;event_type:EventType;tasks:TaskDefinition[];agenda:string[]};
type ProjectTemplate={id:string;name:string;version:number;events:EventDefinition[]};
const uuid=(value:unknown):value is string=>typeof value==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
const eventTypes=['milestone','offline_activity','online_activity'];
const deadlineModes=['event','relative','previous_workday'];
function componentId(key:string){
 const hash=createHash('sha256').update('org-os/project-template/'+key).digest('hex');
 return `${hash.slice(0,8)}-${hash.slice(8,12)}-8${hash.slice(13,16)}-8${hash.slice(17,20)}-${hash.slice(20,32)}`;
}

function catalogTask(key:string):Pick<TaskDefinition,'title'|'template_key'>{
 const task=taskPreset(key);
 if(!task)throw new BadRequestException('请选择任务模板');
 return {title:task.name,template_key:task.key};
}

function label(value:unknown,field:string,max=120){
 const result=typeof value==='string'?value.trim():'';
 if(!result||result.length>max||/[\x00-\x1f]/.test(result))throw new BadRequestException(`请填写有效的${field}（最多 ${max} 字）`);
 return result;
}

function taskDefinition(value:any):TaskDefinition{
 const template_key=value?.template_key;
 if(!taskPreset(template_key))throw new BadRequestException('请选择可用的任务模板');
 const id=uuid(value.id)?value.id:randomUUID();
 const category=value.category;
 validateWorkspace(category===undefined?{}:{category});
 let components:Component[]|undefined;
 if(value.components!==undefined){
  if(!Array.isArray(value.components)||value.components.length>100)throw new BadRequestException('任务组件最多 100 项');
  const seen=new Set<string>();
  components=value.components.map((component:any,index:number)=>{
   if(!isTemplateComponent(component?.type))throw new BadRequestException('活动模板包含未启用的任务组件');
   const key=typeof component.id==='string'&&component.id.length<=120&&component.id&&!seen.has(component.id)?component.id:componentId(id+'/component/'+index);
   if(seen.has(key))throw new BadRequestException('模板组件重复');
   seen.add(key);
   return {id:key,type:component.type,label:label(component.label,'组件名称',200)};
  });
  validateTaskBinding(template_key,components??[]);
 }
 const deadline_mode=value.deadline_mode;
 if(deadline_mode!==undefined&&!deadlineModes.includes(deadline_mode))throw new BadRequestException('请选择模板截止规则');
 const offset_days=value.offset_days;
 if(offset_days!==undefined&&(!Number.isInteger(offset_days)||Math.abs(offset_days)>3650))throw new BadRequestException('相对截止天数无效');
 if(deadline_mode==='relative'&&offset_days===undefined)throw new BadRequestException('请填写相对截止天数');
 return {id,title:label(value.title,'任务名称',180),template_key,category,components,deadline_mode,offset_days};
}

function eventDefinition(value:any,id:string):EventDefinition{
 if(!eventTypes.includes(value?.event_type))throw new BadRequestException('请选择活动类型');
 if(!Array.isArray(value.tasks)||value.tasks.length>150)throw new BadRequestException('每个模板活动最多 150 项任务');
 const agenda=value.agenda??[];
 if(!Array.isArray(agenda)||agenda.length>200)throw new BadRequestException('活动流程最多 200 项');
 const tasks:TaskDefinition[]=value.tasks.map(taskDefinition);
 if(new Set(tasks.map(task=>task.id)).size!==tasks.length)throw new BadRequestException('模板任务重复');
 return {id,name:label(value.name,'活动名称'),event_type:value.event_type,tasks,agenda:agenda.map(item=>label(item,'流程名称',300))};
}

function summary(row:ProjectTemplate){
 const {events,...project}=row;
 return {...project,
  events:events.map(({id,name,event_type,tasks})=>({id,name,event_type,task_count:tasks.length}))};
}
async function findTemplate(id:string,tx:SqlClient=db,lock=false){
 const result=uuid(id)&&await one<ProjectTemplate>(`SELECT id,name,version,events FROM organization_templates WHERE id=$1
  ${lock?'FOR UPDATE':''}`,[id],tx);
 if(!result)throw new NotFoundException('组织模板不存在或不可用');
 return result;
}
function checkVersion(row:ProjectTemplate,expected:unknown){
 if(expected!==row.version)throw new ConflictException('模板已更新，请重新打开后再操作');
}
async function insertTemplate(tx:SqlClient,actor:Actor,name:string,events:EventDefinition[]=[]){
 const row:ProjectTemplate={id:randomUUID(),name,version:1,events};
 await tx.query('INSERT INTO organization_templates(id,name,events,created_by) VALUES($1,$2,$3,$4)',[row.id,name,JSON.stringify(events),actor.id]);
 await audit(tx,actor,'create','organization_template',row.id,null,summary(row));
 return row;
}
async function updateTemplate(tx:SqlClient,actor:Actor,before:ProjectTemplate,next:ProjectTemplate){
 const after={...next,version:before.version+1};
 await tx.query('UPDATE organization_templates SET name=$2,events=$3,version=$4,updated_at=now() WHERE id=$1',
  [after.id,after.name,JSON.stringify(after.events),after.version]);
 await audit(tx,actor,'update','organization_template',after.id,summary(before),summary(after));
 return after;
}

export async function listOrganizationTemplates(actor:Actor){
 requireFeature('project_templates');
 return (await many<ProjectTemplate>(`SELECT id,name,version,events FROM organization_templates
  ORDER BY updated_at DESC,id`)).map(summary);
}
export async function organizationTemplateDetail(actor:Actor,id:string){
 requireRole(actor,'admin');
 requireFeature('project_templates');
 return findTemplate(id);
}

function requireEvent(row:ProjectTemplate,id:unknown){
 const event=row.events.find(event=>event.id===id);
 if(!event)throw new NotFoundException('模板活动不存在');
 return event;
}
function requireTask(event:EventDefinition,id:unknown){
 const task=event.tasks.find(task=>task.id===id);
 if(!task)throw new NotFoundException('模板任务不存在');
 return task;
}

export async function organizationTemplateTaskDetail(actor:Actor,id:string,eventId:string,taskId:string){
 requireRole(actor,'admin');
 requireFeature('project_templates');
 const row=await findTemplate(id);
 const task=requireTask(requireEvent(row,eventId),taskId);
 const workspace=taskConfig({template_key:task.template_key,workspace:task.category?{category:task.category}:{}});
 if(task.components)workspace.components=task.components.map(({id,type,label},index)=>({
  id:id??componentId(task.id+'/component/'+index),type,label,state:'todo',assignee_ids:[],asset_ids:[],
 }));
 return {id:task.id,title:task.title,version:row.version,can_edit:true,workspace,
  deadline_spec:{mode:task.deadline_mode??(task.offset_days!==undefined?'relative':task.template_key==='security'?'previous_workday':'event'),offset_days:task.offset_days}};
}

function editTasks(row:ProjectTemplate,body:any){
 const event=requireEvent(row,body.event_id);
 let tasks=event.tasks;
 if(body.action==='add_task'){
  if(tasks.length>=150)throw new BadRequestException('每个模板活动最多 150 项任务');
  tasks=[...tasks,taskDefinition(catalogTask(body.template_key))];
 }else{
  const task=requireTask(event,body.task_id);
  if(body.action==='remove_task')tasks=tasks.filter(item=>item.id!==task.id);
  else{
   const deadline=body.deadline_spec;
   const changed=taskDefinition({...task,title:body.title??task.title,components:body.workspace?.components??task.components,
    ...(deadline?{deadline_mode:deadline.mode,offset_days:deadline.offset_days}:{})});
   if(changed.components)validateTaskBinding(task.template_key,changed.components,task.components??taskPreset(task.template_key)?.components);
   tasks=tasks.map(item=>item.id===task.id?changed:item);
  }
 }
 return {...row,events:row.events.map(item=>item.id===event.id?{...event,tasks}:item)};
}

function editEvent(row:ProjectTemplate,body:any){
 const prior=body.event_id?requireEvent(row,body.event_id):undefined;
 if(!prior&&row.events.length>=100)throw new BadRequestException('每个项目模板最多 100 个活动');
 const event=eventDefinition({
  ...prior,
  name:body.canonical_name??prior?.name,event_type:body.event_type??prior?.event_type,
  tasks:prior?.tasks??(eventTaskKeys[body.task_preset]??[]).map(key=>taskDefinition(catalogTask(key))),
  agenda:body.agenda??prior?.agenda,
 },prior?.id??randomUUID());
 if(prior)return {event,events:row.events.map(item=>item.id===event.id?event:item)};
 const position=body.insert_before_event_id==null?row.events.length:row.events.findIndex(item=>item.id===body.insert_before_event_id);
 if(position<0)throw new ConflictException('所选插入位置已移除');
 return {event,events:[...row.events.slice(0,position),event,...row.events.slice(position)]};
}

export async function createOrganizationTemplate(actor:Actor,body:any){
 requireRole(actor,'admin');
 requireFeature('project_templates');
 const name=label(body?.name,'项目模板名称');
 return db.transaction(tx=>insertTemplate(tx,actor,name));
}
export async function editOrganizationTemplate(actor:Actor,id:string,body:any){
 requireRole(actor,'admin');
 requireFeature('project_templates');
 return db.transaction(async tx=>{
  const row=await findTemplate(id,tx,true);
  checkVersion(row,body.expected_version);
  if(body.action==='rename')return updateTemplate(tx,actor,row,{...row,name:label(body.name,'项目模板名称')});
  if(body.action==='remove_event'){
   requireEvent(row,body.event_id);
   await detachEvents(tx,id,body.event_id);
   return updateTemplate(tx,actor,row,{...row,events:row.events.filter(event=>event.id!==body.event_id)});
  }
  if(body.action==='reorder_events'){
   const ids=body.event_ids;
   if(!Array.isArray(ids)||ids.length!==row.events.length||new Set(ids).size!==ids.length)
    throw new BadRequestException('节点顺序必须包含模板中的全部节点');
   return updateTemplate(tx,actor,row,{...row,events:ids.map(id=>requireEvent(row,id))});
  }
  if(body.action==='edit_event'){
   const {event,events}=editEvent(row,body);
   return {...await updateTemplate(tx,actor,row,{...row,events}),event_id:event.id};
  }
  if(['add_task','update_task','remove_task'].includes(body.action))return updateTemplate(tx,actor,row,editTasks(row,body));
  if(body.action!=='put_event')throw new BadRequestException('模板操作无效');
  const prior=body.event_id&&row.events.find(event=>event.id===body.event_id);
  if(body.event_id&&!prior)throw new NotFoundException('模板活动不存在');
  if(!prior&&row.events.length>=100)throw new BadRequestException('每个项目模板最多 100 个活动');
  const event=eventDefinition(body.event,prior?.id??randomUUID());
  const events=prior?row.events.map(item=>item.id===event.id?event:item):[...row.events,event];
  return updateTemplate(tx,actor,row,{...row,events});
 });
}

async function activityTemplate(tx:SqlClient,eventId:string){
 const event=uuid(eventId)&&await one<any>(`SELECT e.*,COALESCE(e.organization_template_source_id,p.organization_template_id) AS organization_template_id FROM events e JOIN projects p ON p.id=e.project_id
  WHERE e.id=$1 AND e.deleted_at IS NULL AND p.deleted_at IS NULL AND p.system_key IS NULL FOR UPDATE OF e`,[eventId],tx);
 if(!event)throw new NotFoundException('只能使用本组织的正式活动');
 return event;
}

export async function saveActivityAsTemplate(actor:Actor,eventId:string,body:any){
 requireRole(actor,'admin','manager','teacher','staff');
 requireFeature('project_templates');
 return db.transaction(async tx=>{
  const event=await activityTemplate(tx,eventId);
  if(body.event_version!==event.version)throw new ConflictException('活动已修改，请刷新后再保存模板');
  const updating=body.action==='update';
  if(!updating&&body.action!=='add')throw new BadRequestException('请选择模板保存方式');
  const projectId=updating?event.organization_template_id:body.project_template_id;
  const row=projectId?await findTemplate(projectId,tx,true):null;
  if(updating&&!row?.events.some(item=>item.id===event.organization_template_event_id))
   throw new NotFoundException('来源活动模板已移除，请另存为模板');
  if(row)checkVersion(row,body.expected_template_version);
  if(row&&!updating&&row.events.length>=100)throw new BadRequestException('每个项目模板最多 100 个活动');
  const tasks=await many<any>(`SELECT title,workspace,deadline_spec FROM tasks WHERE event_id=$1 AND deleted_at IS NULL
   AND COALESCE(workspace->'allowed_tags','[]'::jsonb)='[]'::jsonb ORDER BY created_at,id`,[event.id],tx);
  const agenda=await many<{title:string}>('SELECT title FROM event_agenda_items WHERE event_id=$1 AND deleted_at IS NULL ORDER BY sequence',[event.id],tx);
  const definition=eventDefinition({
   name:body.event_name??event.canonical_name,
   event_type:eventTypes.includes(event.event_type)?event.event_type:'milestone',
   tasks:tasks.map(task=>{
    const workspace=task.workspace||{};
    const template_key=workspace.template_key;
    const deadline=task.deadline_spec;
    return {title:task.title,template_key,category:workspace.category,
     components:Array.isArray(workspace.components)?workspace.components.map(({type,label}:Component)=>({type,label})):undefined,
     deadline_mode:deadlineModes.includes(deadline?.mode)?deadline.mode:undefined,
     offset_days:deadline?.mode==='relative'?deadline.offset_days:undefined};
   }),agenda:agenda.map(item=>item.title),
  },updating?event.organization_template_event_id:randomUUID());
  const saved=row?await updateTemplate(tx,actor,row,{...row,events:updating?
   row.events.map(item=>item.id===definition.id?definition:item):[...row.events,definition]}):
   await insertTemplate(tx,actor,label(body.new_project_name,'项目模板名称'),[definition]);
  return {project:summary(saved),event_id:definition.id};
 });
}

export async function instantiateOrganizationTemplate(actor:Actor,id:string,body:any){
 requireRole(actor,'admin','manager','teacher','staff');
 return withTemplateTransaction(body.expected_workspace_mode,'工作台展示模式已变更，请重新打开新建窗口',async(tx,mode)=>{
  // The template lock also orders creation into the same semester's project.
  const row=await findTemplate(id,tx,true);
  checkVersion(row,body.expected_version);
  const selected=body.event_template_id?row.events.filter(item=>item.id===body.event_template_id):row.events;
  if(!selected.length||mode==='two_level'&&!body.event_template_id)throw new BadRequestException('请选择要使用的活动模板');
  const term=semesterFields(body);
  let project=await one<any>(`SELECT * FROM projects WHERE organization_template_id=$1 AND semester_year=$2 AND semester_season=$3 FOR UPDATE`,
   [id,term.semester_year,term.semester_season],tx);
  if(project?.deleted_at)throw new ConflictException('同学期的项目已在回收站，请先恢复项目');
  if(project&&!body.event_template_id)throw new ConflictException('同学期已有这个项目，请向现有项目添加活动');
  if(!project){
   project=await createProject(actor,{...body,...term,name:label(body.name||row.name,'项目名称')},tx);
   await tx.query('UPDATE projects SET organization_template_id=$2 WHERE id=$1',[project.id,id]);
  }
  const added:string[]=[];
  for(const definition of selected){
   const single=!!body.event_template_id;
   const event=await createEvent(actor,{project_id:project.id,
    canonical_name:single?label(body.event_name||definition.name,'活动名称'):definition.name,
    event_type:single&&eventTypes.includes(body.event_type)?body.event_type:definition.event_type,
    ...(single&&body.event_date?{time_spec:{date:{value:body.event_date,certainty:'confirmed'}}}:{})},tx);
   await tx.query('UPDATE events SET organization_template_event_id=$2 WHERE id=$1',[event.id,definition.id]);
   await addTemplateTasks(tx,actor,{project_id:project.id,event_id:event.id},definition.tasks);
   if(definition.agenda.length)await saveEventAgenda(actor,event.id,{expected_version:event.version,items:definition.agenda.map(title=>({title}))},tx);
   added.push(event.id);
  }
  await audit(tx,actor,'initialize_project','project',project.id,null,{organization_template_id:id,event_ids:added,workspace_mode:mode});
  return {...withSemester(project),organization_template_id:id,...(body.event_template_id?{event_id:added[0]}:{})};
 });
}

// Activity assignments can move between projects. An explicit source takes precedence.
async function detachEvents(tx:SqlClient,id:string,eventId?:string){
 await tx.query(`UPDATE events SET organization_template_event_id=NULL,organization_template_source_id=NULL
  WHERE (organization_template_source_id=$1 OR (organization_template_source_id IS NULL
    AND project_id IN (SELECT id FROM projects WHERE organization_template_id=$1)))
    AND ($2::uuid IS NULL OR organization_template_event_id=$2)`,[id,eventId??null]);
}

export async function deleteOrganizationTemplate(actor:Actor,id:string,expected:number){
 requireRole(actor,'admin');
 requireFeature('project_templates');
 return db.transaction(async tx=>{
  const row=await findTemplate(id,tx,true);
  checkVersion(row,expected);
  await detachEvents(tx,id);
  await tx.query('UPDATE projects SET organization_template_id=NULL WHERE organization_template_id=$1',[id]);
  await tx.query('DELETE FROM organization_templates WHERE id=$1',[id]);
  await audit(tx,actor,'delete','organization_template',id,summary(row),null);
  return {deleted:true};
 });
}

const portableFormat='org-os-project-template-v1';
function portableEvent(event:any){
 if(!Array.isArray(event?.tasks)||event.tasks.length>150)throw new BadRequestException('请检查活动中的任务列表');
 const tasks=event.tasks.map((task:any)=>{
  if(!task||task.components!==undefined&&(!Array.isArray(task.components)||task.components.length>100))
    throw new BadRequestException('请检查任务组件');
  const {title,template_key,category,deadline_mode,offset_days}=task;
  return {title,template_key,category,deadline_mode,offset_days,
   components:task.components?.map((item:any)=>({type:item?.type,label:item?.label}))};
 });
 return {name:event.name,event_type:event.event_type,agenda:event.agenda,tasks};
}

export async function exportOrganizationTemplate(actor:Actor,id:string){
 const row=await organizationTemplateDetail(actor,id);
 return {format:portableFormat,name:row.name,events:row.events.map(portableEvent)};
}

export async function importOrganizationTemplate(actor:Actor,body:any){
 requireRole(actor,'admin');
 requireFeature('project_templates');
 if(body?.format!==portableFormat||!Array.isArray(body.events)||body.events.length>100)
  throw new BadRequestException('请选择 Org OS 导出的项目模板文件，每个模板最多 100 个活动');
 const name=label(body.name,'项目模板名称');
 const events=body.events.map((event:any)=>eventDefinition(portableEvent(event),randomUUID()));
 return db.transaction(tx=>insertTemplate(tx,actor,name,events));
}
