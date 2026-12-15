import { BadRequestException, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {featureSettings} from './feature-settings';
import {semesterStructure} from './semester-structure';
import {featureTags} from './identities';
import {withSemester} from './semesters';
import { db, many, one, SqlClient } from './db';
import { Actor, audit, requireRole } from './security';
import { assertTaskAccess, taskVisible, validateTime } from './task-features';
import {assertAssetView} from './asset-access';
import {dateOnly} from './deadline-policy';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const fallbackProject='00000000-0000-4000-8000-000000000001',fallbackEvent='00000000-0000-4000-8000-000000000002';
export async function ensureFallbackEvent(tx:SqlClient){
 await tx.query("INSERT INTO events(id,project_id,canonical_name) VALUES($1,$2,'未分类') ON CONFLICT DO NOTHING",[fallbackEvent,fallbackProject]);
}
export async function ensureFallback(){
 await db.transaction(async tx=>{
 const actor=await one<any>("SELECT id FROM accounts WHERE role='admin' ORDER BY created_at LIMIT 1",[],tx);
 await tx.query("INSERT INTO projects(id,name,system_key,created_by) VALUES($1,'未分类','unclassified',$2) ON CONFLICT DO NOTHING",[fallbackProject,actor.id]);
 if(featureSettings().workspace_mode==='three_level')await ensureFallbackEvent(tx);
 });
}
export async function deadlineFor(spec:any,event:any,tx:SqlClient=db){
 const mode=spec?.mode||'event';const base=event?.time_spec?.date;
 if(['event','previous_workday'].includes(mode)){
  let day=base?.value||null;
  if(day&&mode==='previous_workday'){
   let d=new Date(day+'T00:00:00Z');for(let i=0;i<370;i++){
    d.setUTCDate(d.getUTCDate()-1);const date=d.toISOString().slice(0,10);
    const override=await one<any>('SELECT is_workday FROM workday_overrides WHERE day=$1',[date],tx);
    if(override?override.is_workday:![0,6].includes(d.getUTCDay())){day=date;break;}
   }
  }
  return {...spec,mode,effective_date:day,certainty:base?.certainty||'unknown'};
 }
 if(!['absolute','relative'].includes(mode))throw new BadRequestException('截止日期规则无效');validateTime({date:spec?.date});return {...spec,certainty:spec?.date?.certainty||spec?.certainty||'unknown'};
}
export const listWorkdays=()=>many('SELECT day::text AS day,is_workday FROM workday_overrides ORDER BY day');

export async function setWorkday(actor:Actor|null,body:any){
 if(actor)requireRole(actor,'admin');
 const day=dateOnly(body?.day),working=body?.is_workday;
 if(!day||typeof working!=='boolean')throw new BadRequestException('请选择日期和日期类型');
 const author=actor||{id:null};
 return db.transaction(async tx=>{
  await tx.query('LOCK TABLE workday_overrides IN SHARE ROW EXCLUSIVE MODE');
  const before=await one<{is_workday:boolean}>('SELECT day::text AS day,is_workday FROM workday_overrides WHERE day=$1',[day],tx);
  if(before?.is_workday===working)return {saved:true};
  await tx.query('INSERT INTO workday_overrides(day,is_workday) VALUES($1,$2) ON CONFLICT(day) DO UPDATE SET is_workday=excluded.is_workday',[day,working]);
  await audit(tx,author,'set_workday','working_calendar',randomUUID(),before,{day,is_workday:working,...(!actor?{source:'deployment'}:{})});
  const tasks=await many<any>(`SELECT t.id,t.deadline_spec,e.time_spec FROM tasks t JOIN events e ON e.id=t.event_id
    WHERE t.deleted_at IS NULL AND e.deleted_at IS NULL AND t.deadline_spec->>'mode'='previous_workday'
      AND e.time_spec->'date'->>'value'>$1 ORDER BY t.id FOR UPDATE OF t`,[day],tx);
  for(const task of tasks){
   const spec=await deadlineFor(task.deadline_spec,task,tx);
   if(spec.effective_date===task.deadline_spec.effective_date&&spec.certainty===task.deadline_spec.certainty)continue;
   await tx.query('UPDATE tasks SET deadline_spec=$2,version=version+1 WHERE id=$1',[task.id,JSON.stringify(spec)]);
   await audit(tx,author,'workday_deadline','task',task.id,{deadline_spec:task.deadline_spec},{deadline_spec:spec});
  }
  return {saved:true};
 });
}
export async function validateAssignments(actor:Actor,taskId:string,projectId:string,before:any,after:any,tx:SqlClient){
 const all=[{id:'',old:before?.assignee_ids||[],next:after.assignee_ids||[]},...(after.components||[]).map((c:any)=>({id:c.id,old:before?.components?.find((b:any)=>b.id===c.id)?.assignee_ids||[],next:c.assignee_ids||[]})),...(before?.components||[]).filter((b:any)=>!(after.components||[]).some((a:any)=>a.id===b.id)).map((b:any)=>({id:b.id,old:b.assignee_ids||[],next:[]}))];
 for(const entry of all){
  if(!Array.isArray(entry.next)||entry.next.length>100||new Set(entry.next).size!==entry.next.length)throw new BadRequestException('负责人列表无效');
  for(const id of entry.next){
   if(typeof id!=='string'||!uuid.test(id))throw new BadRequestException('负责人账号不存在');
   // Keep existing historical references editable after an account is removed;
   // adding a new reference still requires an active account.
   if(!entry.old.includes(id)&&!await one('SELECT id FROM accounts WHERE id=$1 AND deleted_at IS NULL',[id],tx))throw new BadRequestException('负责人账号不存在');
  }
  if(JSON.stringify([...entry.old].sort())!==JSON.stringify([...entry.next].sort()))await tx.query('INSERT INTO assignment_records(id,project_id,task_id,component_id,actor_id,before_ids,after_ids,component_label) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[randomUUID(),projectId,taskId,entry.id||null,actor.id,JSON.stringify(entry.old),JSON.stringify(entry.next),entry.id?(after.components?.find((c:any)=>c.id===entry.id)||before?.components?.find((c:any)=>c.id===entry.id))?.label||entry.id:null]);
 }
 for(const c of after.components||[])for(const id of c.asset_ids||[]) {
  if(typeof id!=='string'||!uuid.test(id))throw new BadRequestException('文件标识无效');
  const old=before?.components?.find((b:any)=>b.id===c.id);
  if(!old?.asset_ids?.includes(id))await assertAssetView(actor,id,tx);
 }
}
export async function reminder(actor:Actor,id:string,componentId?:string){
 return db.transaction(async tx=>{
 const task=await assertTaskAccess(actor,id,true,tx);const component=componentId?task.workspace.components?.find((c:any)=>c.id===componentId):null;
 if(componentId&&!component)throw new NotFoundException('组件不存在');
 const recipients=component?component.assignee_ids:[...new Set([task.assignee_account_id,...(task.workspace.assignee_ids||[])].filter(Boolean))];
 const eventId=randomUUID();await tx.query("INSERT INTO outbox_events(id,event_type,payload,processed_at) VALUES($1,'ManualReminder',$2,now())",[eventId,JSON.stringify({id})]);
 let count=0;for(const recipient of recipients||[]){
  const target=await one<any>('SELECT id,role,identity,org_unit FROM accounts WHERE id=$1 AND deleted_at IS NULL',[recipient],tx);
  if(!target||!await taskVisible(target,task,tx))continue;
  await tx.query("INSERT INTO notifications(id,recipient_id,source_event_id,kind,title,body,href) VALUES($1,$2,$3,'reminder',$4,$5,$6)",[randomUUID(),recipient,eventId,`${actor.display_name} 提醒：${task.title}`,component?.label||'请查看任务',task.event_id?`/events/${task.event_id}?task=${id}`:`/projects/${task.project_id}?task=${id}`]);count++;
 }
 await audit(tx,actor,'remind','task',id,null,{component_id:componentId,recipients});return {count};
 });
}
export async function peopleOptions(actor:Actor){
 const rows=await many<any>("SELECT a.id,a.display_name,a.role,a.identity,a.org_unit,a.username,p.id AS person_id FROM accounts a JOIN persons p ON p.account_id=a.id AND p.deleted_at IS NULL AND p.status='active' WHERE a.deleted_at IS NULL ORDER BY a.display_name,a.id");
 const tags=await many<any>('SELECT p.account_id,t.name FROM persons p JOIN person_tags pt ON pt.person_id=p.id JOIN tags t ON t.id=pt.tag_id WHERE p.deleted_at IS NULL AND t.archived_at IS NULL');
 return rows.map(p=>({...p,tags:tags.filter(t=>t.account_id===p.id).map(t=>t.name)}));
}
export async function setPersonTags(actor:Actor,id:string,tags:string[]){
 requireRole(actor,'admin');
 return db.transaction(async tx=>{
 tags=featureTags(tags,(await semesterStructure(undefined,tx)).positions);
 const account=await one<any>('SELECT * FROM accounts WHERE id=$1 AND deleted_at IS NULL',[id],tx);if(!account)throw new NotFoundException('账号不存在');
 let person=await one<any>('SELECT id,deleted_at FROM persons WHERE account_id=$1',[id],tx);
 if(person?.deleted_at)throw new NotFoundException('人员档案已删除');
 if(!person){person={id:randomUUID()};await tx.query('INSERT INTO persons(id,display_name,org_unit,account_id) VALUES($1,$2,$3,$4)',[person.id,account.display_name,account.org_unit,id]);}
 const before=await many('SELECT tag_id FROM person_tags WHERE person_id=$1',[person.id],tx);
 await tx.query('DELETE FROM person_tags WHERE person_id=$1',[person.id]);
 for(const name of [...new Set(tags.map(t=>t.trim()))]){await tx.query('INSERT INTO tags(id,name) VALUES($1,$2) ON CONFLICT(name) DO NOTHING',[randomUUID(),name]);await tx.query('INSERT INTO person_tags(person_id,tag_id) SELECT $1,id FROM tags WHERE name=$2',[person.id,name]);}
 await audit(tx,actor,'set_tags','account',id,before,{tags});return {id,tags};
 });
}

export async function assistantProjects(){return (await many<any>('SELECT id,name,version,status,created_at,semester_year,semester_season,completion_override,owner_org_unit,related_departments,summary FROM projects WHERE deleted_at IS NULL AND system_key IS NULL ORDER BY semester_year DESC,semester_season ASC,created_at DESC')).map(p=>withSemester(p));}
export async function workReport(actor:Actor,query:any){
 const start=query.start||'1970-01-01',end=query.end||'2100-01-01';validateTime({date:{value:start},end_date:{value:end}});
 const rows=await many<any>(`SELECT l.*,a.display_name,a.org_unit FROM audit_logs l LEFT JOIN accounts a ON a.id=l.actor_id WHERE l.created_at >= $1::date AND l.created_at < $2::date+interval '1 day' AND ($3::text='' OR l.actor_id::text=$3) AND ($4::text='' OR a.org_unit=$4) ORDER BY l.created_at`,[start,end,query.person||'',query.department||'']);
 const visible:any[]=[];for(const row of rows){if(row.entity_type==='task'){const task=await one<any>('SELECT * FROM tasks WHERE id=$1',[row.entity_id]);if(task&&!await taskVisible(actor,task))continue;}visible.push({id:row.id,created_at:row.created_at,person:row.display_name,department:row.org_unit,action:row.action,entity_type:row.entity_type,entity_id:row.entity_id});}
 return {start,end,total:visible.length,people:[...new Set(visible.map(r=>r.person))].map(person=>({person,actions:visible.filter(r=>r.person===person).length})),records:visible};
}
