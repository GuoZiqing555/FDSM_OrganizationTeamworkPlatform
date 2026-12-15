import {inTransaction} from './db';
import {BadRequestException,ConflictException,ForbiddenException,NotFoundException} from '@nestjs/common';
import {randomUUID} from 'node:crypto';
import {db,many,one,SqlClient} from './db';
import {Actor,audit,emit} from './security';
import {assertTaskAccess,taskVisible,actorTags} from './task-features';
import {bindSingleComponent} from './task-progress';
import {requireFeature,taskCardMode} from './feature-settings';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const href=(task:any)=>task.event_id?`/events/${task.event_id}?task=${task.id}`:`/projects/${task.project_id}?task=${task.id}`;
async function lockedTask(actor:Actor,id:string,tx:SqlClient,write=false){
 await tx.query('SELECT id FROM tasks WHERE id=$1 FOR UPDATE',[id]);
 return assertTaskAccess(actor,id,write,tx);
}
async function recipients(actor:Actor,task:any,ids:any,tx:SqlClient){
 if(!Array.isArray(ids)||!ids.length||ids.length>100||ids.some(id=>typeof id!=='string'||!uuid.test(id)))throw new BadRequestException('请选择有效的审核人');
 const unique=[...new Set<string>(ids)];
 for(const id of unique){
   const person=await one<Actor>('SELECT * FROM accounts WHERE id=$1 AND deleted_at IS NULL',[id],tx);
   if(!person||person.role==='guest'||!await taskVisible(person,task,tx))throw new BadRequestException('所选审核人无法访问此任务或不具备审核身份');
 }
 return unique;
}
function comment(value:any){if(value!==undefined&&(typeof value!=='string'||value.length>10000))throw new BadRequestException('意见说明最多 10000 字');return value||'';}
async function notify(tx:SqlClient,actor:Actor,task:any,ids:string[],title:string,kind='review',roundId?:string){
 const source=randomUUID();await tx.query("INSERT INTO outbox_events(id,event_type,payload,processed_at) VALUES($1,'TaskReviewNotification',$2,now())",[source,JSON.stringify({task_id:task.id,...(roundId?{round_id:roundId}:{})})]);
 for(const recipient of new Set(ids))await tx.query("INSERT INTO notifications(id,recipient_id,source_event_id,kind,title,body,href) VALUES($1,$2,$3,$4,$5,$6,$7)",[randomUUID(),recipient,source,kind,`${title}：${task.title}`,`${actor.display_name} · 请查看任务送审记录`,href(task)]);
}
async function record(tx:SqlClient,actor:Actor,task:any,roundId:string,action:string,note:string,ids:string[]=[]){
 await tx.query('INSERT INTO task_review_records(id,round_id,actor_id,action,comment,recipient_ids) VALUES($1,$2,$3,$4,$5,$6)',[randomUUID(),roundId,actor.id,action,note,JSON.stringify(ids)]);
 await audit(tx,actor,`task_review_${action}`,'task',task.id,null,{round_id:roundId,comment:note,recipient_ids:ids});
}
async function clearPendingNotices(tx:SqlClient,roundId:string,recipient?:string){
 await tx.query(`DELETE FROM notifications WHERE kind='review_pending'
  AND ($2::uuid IS NULL OR recipient_id=$2) AND source_event_id IN
  (SELECT id FROM outbox_events WHERE event_type='TaskReviewNotification' AND payload->>'round_id'=$1)`,[roundId,recipient||null]);
}
async function setState(tx:SqlClient,actor:Actor,task:any,state:string){
 const workspace=bindSingleComponent({...task.workspace,state,state_manual:true});
 await tx.query('UPDATE tasks SET workspace=$2,version=version+1,updated_at=now() WHERE id=$1',[task.id,JSON.stringify(workspace)]);
 await audit(tx,actor,'review_state','task',task.id,{workspace:task.workspace},{workspace});
 await emit(tx,'TaskChanged',{id:task.id});
}

export async function taskReviews(actor:Actor,taskId:string){
 const task=await assertTaskAccess(actor,taskId);
 const rounds=await many<any>('SELECT r.*,a.display_name AS submitter_name FROM task_review_rounds r JOIN accounts a ON a.id=r.submitted_by WHERE r.task_id=$1 ORDER BY r.created_at DESC,r.id',[taskId]);
 const people=await many<any>(`SELECT p.*,a.display_name,person.id AS person_id FROM task_review_recipients p JOIN task_review_rounds r ON r.id=p.round_id JOIN accounts a ON a.id=p.account_id LEFT JOIN persons person ON person.account_id=a.id AND person.deleted_at IS NULL WHERE r.task_id=$1 ORDER BY a.display_name`,[taskId]);
 const history=await many<any>(`SELECT h.*,a.display_name,person.id AS person_id FROM task_review_records h JOIN task_review_rounds r ON r.id=h.round_id JOIN accounts a ON a.id=h.actor_id LEFT JOIN persons person ON person.account_id=a.id AND person.deleted_at IS NULL WHERE r.task_id=$1 ORDER BY h.created_at,h.id`,[taskId]);
 return rounds.map(r=>({...r,recipients:people.filter(p=>p.round_id===r.id),history:history.filter(h=>h.round_id===r.id),can_withdraw:!['guest','leader'].includes(actor.role)&&r.status==='pending'&&r.submitted_by===actor.id,can_review:actor.role!=='guest'&&task.workspace.components?.some((c:any)=>c.id===r.component_id&&c.type==='review')&&r.status==='pending'&&people.some(p=>p.round_id===r.id&&p.account_id===actor.id&&p.decision==='pending')}));
}

/** A lightweight read-only board of active submissions. It deliberately does
 * not expose component contents; opening the linked task still applies the
 * normal task access checks. Only the sender receives can_process=true. */
export async function reviewBoard(actor:Actor,query:any={}){
 if(actor.anonymous)throw new ForbiddenException('请先登录后查看审核表');
 const status=['pending','completed'].includes(query.status)?query.status:null;
 const args=[status,actor.role==='admin',await actorTags(actor)];
 const from=`FROM task_review_rounds r
   JOIN tasks t ON t.id=r.task_id AND t.deleted_at IS NULL
   JOIN projects p ON p.id=t.project_id AND p.deleted_at IS NULL
   LEFT JOIN events e ON e.id=t.event_id AND e.deleted_at IS NULL
   JOIN accounts submitter ON submitter.id=r.submitted_by
   WHERE (t.event_id IS NULL OR e.id IS NOT NULL)
   AND EXISTS(SELECT 1 FROM jsonb_array_elements(COALESCE(t.workspace->'components','[]')) c WHERE c->>'id'=r.component_id AND c->>'type'='review')
   AND ($1::text IS NULL OR r.status=$1)
   AND ($2::boolean OR jsonb_array_length(COALESCE(t.workspace->'allowed_tags','[]'))=0 OR (t.workspace->'allowed_tags') ?| $3::text[])`;
 const total=Number((await one<any>(`SELECT count(*) AS count ${from}`,args))?.count||0);
 const page=Math.min(Math.max(0,Math.floor(Number(query.page)||0)),Math.max(0,Math.ceil(total/25)-1));
 const rounds=await many<any>(`SELECT r.id AS round_id,r.component_id,r.status,r.created_at,r.submitted_by,
   submitter.display_name AS submitter_name,t.id AS task_id,t.title,
   (SELECT c->>'label' FROM jsonb_array_elements(t.workspace->'components') c WHERE c->>'id'=r.component_id LIMIT 1) AS component_label,
   e.id AS event_id,e.canonical_name AS event_name,p.id AS project_id,p.name AS project_name
   ${from} ORDER BY r.created_at DESC,r.id LIMIT 25 OFFSET $4`,[...args,page*25]);
 const ids=rounds.map(r=>r.round_id);
 const people=ids.length?await many<any>(`SELECT rr.round_id,rr.account_id,rr.decision,a.display_name
   FROM task_review_recipients rr JOIN accounts a ON a.id=rr.account_id WHERE rr.round_id=ANY($1::uuid[])
   ORDER BY a.display_name`,[ids]):[];
 return {page,total,has_more:(page+1)*25<total,items:rounds.map(row=>{
   const href=row.event_id?`/events/${row.event_id}?task=${row.task_id}`:`/projects/${row.project_id}?task=${row.task_id}`;
   return {round_id:row.round_id,status:row.status,created_at:row.created_at,project_id:row.project_id,project_name:row.project_name,
     event_id:row.event_id,event_name:row.event_name,task_id:row.task_id,task_title:row.title,component_label:row.component_label||'送审',
     submitter_id:row.submitted_by,submitter_name:row.submitter_name,recipients:people.filter(p=>p.round_id===row.round_id),href,
     can_process:row.submitted_by===actor.id&&row.status==='pending'&&!['guest','leader'].includes(actor.role)};
 })};
}

export async function submitTaskReview(actor:Actor,taskId:string,body:any,transaction?:SqlClient){
 return inTransaction(transaction,async tx=>{
   requireFeature('review');
   if(taskCardMode()==='simple')throw new ForbiddenException('简洁模式请使用任务提醒');
   const task=await lockedTask(actor,taskId,tx,true);
   const component=task.workspace.components?.find((c:any)=>c.id===body.component_id&&c.type==='review');
   if(!component)throw new BadRequestException('送审组件不存在');
   const savedRecipients=task.workspace.components.length===1?(task.workspace.assignee_ids??[task.assignee_account_id].filter(Boolean)):component.assignee_ids;
   const ids=await recipients(actor,task,body.recipient_ids===undefined?savedRecipients:body.recipient_ids,tx),note=comment(body.comment);
   const prior=await one<any>('SELECT * FROM task_review_rounds WHERE task_id=$1 AND component_id=$2 ORDER BY created_at DESC LIMIT 1',[taskId,component.id],tx);
   if(prior?.status==='pending')throw new ConflictException('本轮仍在审核中，请等待审核意见');
   const roundId=randomUUID();
   const snapshot={state:task.workspace.state,state_manual:task.workspace.state_manual,applied_version:task.version+1};
   await tx.query('INSERT INTO task_review_rounds(id,task_id,component_id,submitted_by,undo_snapshot) VALUES($1,$2,$3,$4,$5)',[roundId,taskId,component.id,actor.id,JSON.stringify(snapshot)]);
   for(const id of ids)await tx.query('INSERT INTO task_review_recipients(round_id,account_id) VALUES($1,$2)',[roundId,id]);
   await record(tx,actor,task,roundId,'submitted',note,ids);
   await setState(tx,actor,task,'in_progress');
   await notify(tx,actor,task,ids,'待你审核','review_pending',roundId);
   return {round_id:roundId};
 });
}

/** Undo the latest review submission. Withdrawal removes the round, its history and its pending notices atomically. */
export async function withdrawTaskReview(actor:Actor,taskId:string,roundId:string,transaction?:SqlClient){
 return inTransaction(transaction,async tx=>{
   requireFeature('review');
   const task=await lockedTask(actor,taskId,tx,true);
   const round=await one<any>('SELECT * FROM task_review_rounds WHERE id=$1 AND task_id=$2 FOR UPDATE',[roundId,taskId],tx);
   if(!round)throw new NotFoundException('送审记录不存在');
   if(round.submitted_by!==actor.id)throw new ForbiddenException('只有送审人可以撤回');
   if(round.status!=='pending')throw new ConflictException('本轮送审已经结束，不能撤回');
   const latest=await one<any>('SELECT id FROM task_review_rounds WHERE task_id=$1 AND component_id=$2 ORDER BY created_at DESC,id DESC LIMIT 1',[taskId,round.component_id],tx);
   if(!latest||latest.id!==roundId)throw new ConflictException('只可撤回当前组件最新的一轮送审');
   await tx.query(`DELETE FROM notifications WHERE source_event_id IN (SELECT id FROM outbox_events WHERE event_type='TaskReviewNotification' AND payload->>'round_id'=$1)`,[roundId]);
   await tx.query("DELETE FROM outbox_events WHERE event_type='TaskReviewNotification' AND payload->>'round_id'=$1",[roundId]);
   await tx.query('DELETE FROM task_review_records WHERE round_id=$1',[roundId]);
   await tx.query('DELETE FROM task_review_recipients WHERE round_id=$1',[roundId]);
   await tx.query('DELETE FROM task_review_rounds WHERE id=$1',[roundId]);
   const snapshot=round.undo_snapshot;
   // Never overwrite changes made after submission (including a manual state
   // change back to yellow).
   const workspace=task.version===snapshot.applied_version
     ?bindSingleComponent({...task.workspace,state:snapshot.state||'todo',state_manual:snapshot.state_manual??false}):task.workspace;
   await tx.query('UPDATE tasks SET workspace=$2,version=version+1,updated_at=now() WHERE id=$1',[taskId,JSON.stringify(workspace)]);
   await audit(tx,actor,'undo_review_submission','task',taskId,{round_id:roundId},{removed:true});
   await emit(tx,'TaskChanged',{id:taskId});
   return {status:'withdrawn',undone:true};
 });
}
export async function actOnTaskReview(actor:Actor,taskId:string,roundId:string,body:any,transaction?:SqlClient){
 return inTransaction(transaction,async tx=>{
   requireFeature('review');
   const task=await lockedTask(actor,taskId,tx);
   if(actor.role==='guest')throw new ForbiddenException('观察员不能审核');
   const round=await one<any>('SELECT * FROM task_review_rounds WHERE id=$1 AND task_id=$2',[roundId,taskId],tx);
   if(!round)throw new NotFoundException('送审记录不存在');
   if(!task.workspace.components?.some((c:any)=>c.id===round.component_id&&c.type==='review'))throw new ConflictException('送审组件已移除');
   if(round.status!=='pending')throw new ConflictException('本轮审核已结束，请查看最新记录');
   const reviewer=await one<any>('SELECT * FROM task_review_recipients WHERE round_id=$1 AND account_id=$2',[roundId,actor.id],tx);
   if(!reviewer||reviewer.decision!=='pending')throw new ForbiddenException('你不在本轮待审核人员中');
   if(body.action!=='commented')throw new BadRequestException('请填写并提交个人意见');
   const note=comment(body.comment).trim();
   if(!note)throw new BadRequestException('请先填写个人意见');
   await tx.query("UPDATE task_review_recipients SET decision='commented',comment=$3 WHERE round_id=$1 AND account_id=$2",[roundId,actor.id,note]);
   await clearPendingNotices(tx,roundId,actor.id);
   await record(tx,actor,task,roundId,'commented',note);
   await notify(tx,actor,task,[round.submitted_by],'收到审核意见','review_result',roundId);
   const pending=await one("SELECT 1 FROM task_review_recipients WHERE round_id=$1 AND decision='pending' LIMIT 1",[roundId],tx);
   const status=pending?round.status:'completed';
   await tx.query('UPDATE task_review_rounds SET status=$2 WHERE id=$1',[roundId,status]);
   // Comments complete the review round independently of the task's progress.
   // Bump the task version so concurrent editors refresh and withdrawal sees the new review activity.
   await tx.query('UPDATE tasks SET version=version+1,updated_at=now() WHERE id=$1',[taskId]);
   return {status};
 });
}
