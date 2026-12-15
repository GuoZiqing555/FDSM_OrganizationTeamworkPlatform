import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Actor } from './security';
import { db, many, one, SqlClient } from './db';

import {taskPreset} from './task-catalog';
import {taskBinding,taskStateKeys as states} from '../../../packages/organization-assembly/catalog.cjs';
const {taskComponents}=require('../../../packages/organization-assembly/catalog.json') as {taskComponents:Record<string,unknown>};


export function validateWorkspace(value:any) {
  if(!value || typeof value!=='object'||Array.isArray(value)) throw new BadRequestException('任务配置无效');
  if(value.template_key!==undefined&&!taskPreset(value.template_key))throw new BadRequestException('任务模板不存在');
  if(value.category!==undefined&&!['模板','基本','前期准备','物料','人员','后期'].includes(value.category))throw new BadRequestException('任务分类无效');
  if(value.state!==undefined&&!states.includes(value.state))throw new BadRequestException('任务标记无效');
  if(value.allowed_tags!==undefined&&(!Array.isArray(value.allowed_tags)||value.allowed_tags.some((t:any)=>typeof t!=='string'||t.length>80)))throw new BadRequestException('保密标签无效');
  if(value.steps!==undefined&&(!Array.isArray(value.steps)||value.steps.length>50||value.steps.some((s:any)=>!s||typeof s.label!=='string'||!states.includes(s.state))))throw new BadRequestException('流程记录无效');
  if(value.features!==undefined&&(!value.features||typeof value.features!=='object'||Object.values(value.features).some(v=>typeof v!=='boolean')))throw new BadRequestException('功能配置无效');
  if(value.assignee_ids!==undefined&&(!Array.isArray(value.assignee_ids)||value.assignee_ids.length>100))throw new BadRequestException('负责人列表无效');
  if(value.components!==undefined){
    if(!Array.isArray(value.components)||value.components.length>100)throw new BadRequestException('组件最多 100 项');
    const ids=new Set();
    for(const c of value.components){
      if(!c||typeof c.id!=='string'||c.id.length>120||!c.id||ids.has(c.id)||typeof c.type!=='string'||typeof c.label!=='string'||c.label.trim().length>200||!c.label.trim()||!states.includes(c.state)||!Array.isArray(c.asset_ids)||c.asset_ids.length>200||c.asset_ids.some((id:any)=>typeof id!=='string'||id.length>100)||!Array.isArray(c.assignee_ids)||c.assignee_ids.length>100||c.assignee_ids.some((id:any)=>typeof id!=='string'||id.length>100))throw new BadRequestException('组件字段无效');
      ids.add(c.id);
      if(!Object.hasOwn(taskComponents,c.type)){
        throw new BadRequestException('组件类型无效');
      }
      if(c.text!==undefined&&(typeof c.text!=='string'||c.text.length>100000))throw new BadRequestException('组件文字无效');
      if(c.time_spec!==undefined)validateTime(c.time_spec);
      if(c.items!==undefined){
        if(c.type!=='download'||!Array.isArray(c.items)||c.items.length>200)throw new BadRequestException('下载资料列表无效');
        const itemIds=new Set();
        for(const item of c.items){if(!item||typeof item.id!=='string'||item.id.length>120||!item.id||itemIds.has(item.id)||typeof item.note!=='string'||item.note.length>2000||!Array.isArray(item.asset_ids)||item.asset_ids.length>100||item.asset_ids.some((id:any)=>typeof id!=='string'||id.length>100))throw new BadRequestException('下载项目无效');itemIds.add(item.id);}
      }
    }
  }
  return value;
}

/** Editor identity is supplied by the server, never trusted from a form or AI. */
export function recordComponentEdits(workspace:any,before:any,actor:Actor){
  if(!workspace.components)return workspace;
  return {...workspace,components:workspace.components.map((component:any)=>{
    const old=before?.components?.find((c:any)=>c.id===component.id);
    const {last_editor_id,last_editor_name,last_edited_at,...clean}=component;
    if(['message_board','personal_reminder'].includes(component.type))return {...clean,assignee_ids:[],asset_ids:[],state:'todo'};
    if(component.type==='text'){
      if((component.text||'')!==(old?.text||''))Object.assign(clean,{last_editor_id:actor.id,last_editor_name:actor.display_name,last_edited_at:new Date().toISOString()});
      else if(old?.last_editor_id)Object.assign(clean,{last_editor_id:old.last_editor_id,last_editor_name:old.last_editor_name,last_edited_at:old.last_edited_at});
    }
    if(component.type==='download'){
      clean.assignee_ids=[];
      if(component.items)clean.asset_ids=[...new Set(component.items.flatMap((item:any)=>item.asset_ids))];
    }
    return clean;
  })};
}

type ComponentRef={type:string;id?:string};
export function validateTaskBinding(key:string,components:ComponentRef[],previous?:ComponentRef[]){
 const binding=taskBinding(key);
 if(binding?.eventField==='location'&&components.length)throw new BadRequestException('地点任务只能使用所属活动的地点');
 const required=binding?.requiredComponent;
 if(!required)return;
 const original=previous?.find(item=>item.type===required);
 const current=components.find(item=>item.type===required);
 if(!current||(original?.id&&current.id!==original.id))
  throw new BadRequestException('请保留「'+taskPreset(key)?.name+'」任务的内置组件');
}

export function taskConfig(body:any) {
  const preset=taskPreset(body.template_key||body.workspace?.template_key||'note');
  if(!preset)throw new BadRequestException('任务模板不存在');
  const input=validateWorkspace(body.workspace||{});
  if(input.template_key!==undefined&&input.template_key!==preset.key)throw new BadRequestException('任务预设不一致');
  validateTaskBinding(preset.key,input.components??preset.components);
  return {template_key:preset.key,category:preset.category,features:preset.features,steps:preset.steps.map((label:string)=>({label,state:'todo'})),components:preset.components,warning:preset.warning,auto_after_event:preset.auto_after_event,portfolio:preset.portfolio,complete_on_upload:!!preset.complete_on_upload,...input};
}

/** Personnel tasks record associated people's names without replacing free text. */
export async function appendPersonnelNames(workspace:any,assigneeId:string|null,tx:SqlClient){
 const category=workspace.category||taskPreset(workspace.template_key)?.category;
 if(category!=='人员')return workspace;
 const ids=[...new Set<string>([...(workspace.assignee_ids??[assigneeId].filter(Boolean)),...(workspace.components||[]).flatMap((c:any)=>c.assignee_ids||[])])];
 if(!ids.length)return workspace;
 if(ids.some(id=>typeof id!=='string'||!/^[0-9a-f-]{36}$/i.test(id)))throw new BadRequestException('负责人无效');
 const people=await many<any>('SELECT id,display_name FROM accounts WHERE id=ANY($1::uuid[]) AND deleted_at IS NULL',[ids],tx);
 let components=(workspace.components||[]).map((c:any)=>({...c}));
 if(!components.some((c:any)=>c.type==='text'))components.push({id:'personnel-names',type:'text',label:'人员信息',state:'todo',text:'',assignee_ids:[],asset_ids:[]});
 const texts=components.filter((c:any)=>c.type==='text');
 const recorded=texts.map((c:any)=>c.text||'').join('\n');
 const missing=[...new Set(ids.map(id=>people.find(p=>p.id===id)?.display_name).filter((name):name is string=>!!name&&!recorded.includes(name)))];
 if(missing.length)texts[0].text=[texts[0].text?.trim(),...missing].filter(Boolean).join(' ');
 return {...workspace,components};
}

export async function actorTags(actor:Actor,tx:SqlClient=db):Promise<string[]> {
  if(actor.anonymous)return [];
  const rows=await many<any>('SELECT t.name FROM tags t JOIN person_tags pt ON pt.tag_id=t.id JOIN persons p ON p.id=pt.person_id WHERE p.account_id=$1 AND p.deleted_at IS NULL AND t.archived_at IS NULL',[actor.id],tx);
  return [actor.role,actor.identity,...rows.map(r=>r.name)].filter(Boolean);
}
export async function taskVisible(actor:Actor,task:any,tx:SqlClient=db) {
  if(!inSharedScope(actor,task.project_id,task.event_id))return false;
  if(actor.role==='admin')return true;
  const labels=task.workspace?.allowed_tags;
  if(!labels?.length)return true;
  const tags=await actorTags(actor,tx);
  return labels.some((label:string)=>tags.includes(label));
}
export async function filterTasks(actor:Actor,tasks:any[],tx:SqlClient=db) {
  const tags=await actorTags(actor,tx);
  return tasks.filter(t=>inSharedScope(actor,t.project_id,t.event_id)&&(actor.role==='admin'||!t.workspace?.allowed_tags?.length||t.workspace.allowed_tags.some((s:string)=>tags.includes(s))));
}
// The task workflow and its linked files respect the same reviewer assignment.
export function canReviewAssignment(actor:Actor,reviewerId:string|null) {
  return !reviewerId || actor.role==='admin' || reviewerId===actor.id;
}

export async function assertTaskAccess(actor:Actor,id:string,write=false,tx:SqlClient=db) {
  const task=await one<any>(`SELECT t.* FROM tasks t JOIN projects p ON p.id=t.project_id LEFT JOIN events e ON e.id=t.event_id
    WHERE t.id=$1 AND t.deleted_at IS NULL AND p.deleted_at IS NULL AND (t.event_id IS NULL OR e.deleted_at IS NULL)`,[id],tx);
  if(!task||!await taskVisible(actor,task,tx))throw new NotFoundException('任务不存在或无权访问');
  if(write&&['leader','guest'].includes(actor.role))throw new ForbiddenException('没有修改此任务的权限');
  return task;
}

export function effectiveDeadline(spec:any,date?:string) {
  if(spec?.mode==='relative'&&!spec.locked){
    const n=Number(spec.offset_days);
    if(!Number.isInteger(n)||Math.abs(n)>3650)throw new BadRequestException('相对截止日期需为整数天数');
    return {...spec,effective_date:date?new Date(Date.parse(date+'T00:00:00Z')+n*86400000).toISOString().slice(0,10):null};
  }
  return spec;
}
export function validateTime(spec:any) {
  for(const v of [spec?.date?.value,spec?.end_date?.value])if(v&&(!/^\d{4}-\d{2}-\d{2}$/.test(v)||!Number.isFinite(Date.parse(v))||new Date(v).toISOString().slice(0,10)!==v))throw new BadRequestException('日期无效');
  for(const v of [spec?.time_of_day?.start,spec?.time_of_day?.end])if(v&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(v))throw new BadRequestException('时间无效');
  const date=spec?.date?.value,end=spec?.end_date?.value||date;
  if(date&&end&&`${end}T${spec.time_of_day?.end||'23:59'}`<`${date}T${spec.time_of_day?.start||'00:00'}`)throw new BadRequestException('结束时间不能早于开始时间');
}
import {inSharedScope} from './shared-scope';
