import {BadRequestException,ConflictException,NotFoundException} from '@nestjs/common';
import {db,inTransaction,many,one,SqlClient} from './db';
import {Actor,requireRole} from './security';
import {filterTasks} from './task-features';
import {updateTask} from './work';
import {featureSettings} from './feature-settings';
import {eventForMode} from './event-dates';
import {addDays,dateOnly,deadlineRule,manualDeadline,recommendedDay,todayInShanghai,deadlineUnavailableReason} from './deadline-policy';

type SharedDeadlines={onlyEvent:boolean};

async function context(actor:Actor,id:string,tx:SqlClient=db,shared?:SharedDeadlines){
 const stored=await one<any>('SELECT e.* FROM events e JOIN projects p ON p.id=e.project_id WHERE e.id=$1 AND e.deleted_at IS NULL AND p.deleted_at IS NULL',[id],tx);
 if(!stored)throw new NotFoundException('活动不存在');
 const event=eventForMode(stored,featureSettings().workspace_mode);
 const unavailable=deadlineUnavailableReason(event);if(unavailable)throw new ConflictException(unavailable);
 const start=dateOnly(event.time_spec?.date?.value),end=dateOnly(event.time_spec?.end_date?.value)||start;
 const events=shared?.onlyEvent?[event]:await many<any>('SELECT id,version,event_type,time_spec FROM events WHERE project_id=$1 AND deleted_at IS NULL',[event.project_id],tx);
 const first=events.filter(e=>e.event_type==='offline_activity'&&dateOnly(e.time_spec?.date?.value)).sort((a,b)=>a.time_spec.date.value.localeCompare(b.time_spec.date.value))[0];
 const rows=await many<any>(`SELECT * FROM tasks WHERE event_id=$1 AND deleted_at IS NULL
  ${shared?"AND COALESCE(workspace->'allowed_tags','[]'::jsonb)='[]'::jsonb":''} ORDER BY created_at,id`,[id],tx);
 const tasks=shared?rows:await filterTasks(actor,rows,tx);
 return {event,first,tasks,start,end};
}
async function recommend(task:any,ctx:any,redundancy:number,tx:SqlClient){
 const rule=deadlineRule(task);if(!rule)return {date:null,reason:'无需统一安排截止日期'};
 const anchor=rule.anchor==='first_offline'?ctx.first?.time_spec?.date?.value:rule.anchor==='end'?ctx.event.time_spec?.end_date?.value||ctx.event.time_spec?.date?.value:ctx.event.time_spec?.date?.value;
 if(!dateOnly(anchor))return {date:null,reason:rule.anchor==='first_offline'?'请先设置首场线下活动日期':'请先设置活动日期'};
 let date=recommendedDay(rule,anchor,redundancy);
 if(rule.workday)for(let i=0;i<370;i++){
  const override=await one<any>('SELECT is_workday FROM workday_overrides WHERE day=$1',[date],tx);
  if(override?override.is_workday:![0,6].includes(new Date(date+'T00:00:00Z').getUTCDay()))break;
  date=addDays(date,-1);
 }
 return {date,reason:rule.reason};
}
function redundancy(value:any){const n=Number(value??50);if(!Number.isFinite(n)||n<0||n>100)throw new BadRequestException('提前度应在 0–100 之间');return n;}
export async function eventDeadlines(actor:Actor,id:string,value:any=50,shared?:SharedDeadlines){
 const amount=redundancy(value),ctx=await context(actor,id,db,shared),rows=[];
 for(const task of ctx.tasks){
  const spec=task.deadline_spec||{},manual=manualDeadline(spec);
  if(!deadlineRule(task)&&!manual)continue;
  const rec=await recommend(task,ctx,amount,db);
  rows.push({id:task.id,title:task.title,version:task.version,date:dateOnly(spec.mode==='absolute'?spec.date?.value:spec.effective_date),manual,recommended_date:rec.date,reason:rec.reason,certainty:spec.date?.certainty||spec.certainty||'unknown'});
 }
 return {event_id:id,event_name:ctx.event.canonical_name,event_version:ctx.event.version,today:todayInShanghai(),event_date:ctx.start,event_end_date:ctx.end,rows};
}
export async function saveEventDeadlines(actor:Actor,id:string,body:any,transaction?:SqlClient,shared?:SharedDeadlines){
 requireRole(actor,'admin','teacher','manager','staff');
 if(!Array.isArray(body?.items)||!body.items.length||body.items.length>500||body.items.some((i:any)=>!i||typeof i.id!=='string'||!Number.isInteger(i.expected_version))||new Set(body.items.map((i:any)=>i.id)).size!==body.items.length)throw new BadRequestException('任务列表无效');
 const amount=redundancy(body.redundancy);
 return inTransaction(transaction,async tx=>{
  await tx.query('SELECT id FROM events WHERE id=$1 FOR UPDATE',[id]);
  const ctx=await context(actor,id,tx,shared);
  if(ctx.event.version!==body.expected_event_version)throw new ConflictException('活动已修改，请重新打开后调整截止日期');
  const results=[];
  for(const item of body.items){
   const task=ctx.tasks.find(t=>t.id===item.id);
   if(!task)throw new BadRequestException('任务不属于此活动或无权访问');
   if(task.version!==item.expected_version)throw new ConflictException(`「${task.title}」已修改，请重新打开后调整`);
   if(!dateOnly(item.date)||!['manual','recommendation'].includes(item.source))throw new BadRequestException('截止日期无效');
   if(item.source==='recommendation'){
    if(manualDeadline(task.deadline_spec))throw new ConflictException(`「${task.title}」已手动设置截止日期，已保护`);
    const rec=await recommend(task,ctx,amount,tx);if(rec.date!==item.date)throw new ConflictException('推荐依据已变化，请重新推荐');
   }
   const spec={mode:'absolute',date:{value:item.date,certainty:item.source==='manual'?'confirmed':ctx.event.time_spec?.date?.certainty||'unknown'},manual:item.source==='manual',source:item.source};
   const updated=await updateTask(actor,task.id,{expected_version:task.version,deadline_spec:spec},tx,null,null,item.source==='recommendation'?'recommendation':undefined);
   results.push({id:updated.id,version:updated.version,deadline_spec:updated.deadline_spec});
  }
  return {items:results};
 });
}
