import {BadRequestException,ConflictException,ForbiddenException,NotFoundException} from '@nestjs/common';
import {randomUUID} from 'node:crypto';
import {db,many,one,SqlClient} from './db';
import {taskCardMode} from './feature-settings';
import {Actor,audit} from './security';
import {assertTaskAccess,filterTasks,taskVisible} from './task-features';

import {simpleCardTypes,isVenueTask} from '../../../packages/organization-assembly/catalog.cjs';
export {simpleCardTypes};
const uuid=(value:unknown):value is string=>typeof value==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
export const simpleCardType=(value:unknown):value is keyof typeof simpleCardTypes=>typeof value==='string'&&Object.hasOwn(simpleCardTypes,value);

async function card(actor:Actor,id:string,type:'message_board'|'personal_reminder',tx:SqlClient=db){
 if(!uuid(id))throw new NotFoundException('任务不存在');
 const task=await assertTaskAccess(actor,id,false,tx);
 if(isVenueTask(task))
  throw new ForbiddenException('请直接编辑活动地点');
 const available=(task.workspace?.components||[]).some((entry:any)=>entry.type===type);
 if(!available&&taskCardMode()!=='simple')throw new ForbiddenException('此任务卡片没有该组件');
 return task;
}
function input(body:any){
 const text=typeof body?.text==='string'?body.text.trim():'';
 if(!text||text.length>2000||!uuid(body?.request_id))throw new BadRequestException('请填写 1 至 2000 字的内容');
 return {text,id:body.request_id};
}

async function messageBoard(actor:Actor,taskId:string,componentId:unknown,tx:SqlClient=db){
 const task=await card(actor,taskId,'message_board',tx);
 const components:{id:string;type:string}[]=task.workspace?.components||[];
 const simple=taskCardMode()==='simple';
 const preferred=components.find(item=>item.type==='message_board')||(simple?components.find(item=>item.type==='text'):undefined);
 if(componentId===undefined)return preferred?.id??null;
 if(typeof componentId!=='string'||!componentId||componentId.length>120)throw new BadRequestException('留言板编号无效');
 if(!components.some(item=>item.id===componentId&&(item.type==='message_board'||simple&&item.type==='text')))
  throw new NotFoundException('该留言板不存在');
 return componentId;
}

export async function cardMessages(actor:Actor,id:string,before?:string,componentId?:string){
 const scope=await messageBoard(actor,id,componentId);
 if(before!==undefined&&(typeof before!=='string'||!/^\d{1,18}$/.test(before)))throw new BadRequestException('无效的留言页码');
 const rows=await many<any>(`SELECT id,sender_name,sender_id=$2 AS mine,body,created_at,seq::text AS seq FROM task_card_messages
  WHERE task_id=$1 AND ($3::bigint IS NULL OR seq<$3::bigint) AND component_id IS NOT DISTINCT FROM $4::text
  ORDER BY task_card_messages.seq DESC LIMIT 61`,[id,actor.id,before??null,scope]);
 const items=rows.slice(0,60);
 return {items:items.reverse(),before:rows.length>60?items[0].seq:null};
}
export async function addCardMessage(actor:Actor,taskId:string,body:any){
 const {id,text}=input(body);
 if(!uuid(taskId))throw new NotFoundException('任务不存在');
 return db.transaction(async tx=>{
  await tx.query('SELECT id FROM tasks WHERE id=$1 FOR SHARE',[taskId]);
  const scope=await messageBoard(actor,taskId,body.component_id,tx);
  const result=await one(`INSERT INTO task_card_messages(id,task_id,sender_id,sender_name,body,component_id) VALUES($1,$2,$3,$4,$5,$6)
   ON CONFLICT DO NOTHING RETURNING id`,[id,taskId,actor.id,actor.display_name,text,scope],tx);
  if(result)await audit(tx,actor,'post_message','task',taskId,null,{message_id:id,component_id:scope});
  else if(!await one('SELECT id FROM task_card_messages WHERE id=$1 AND task_id=$2 AND sender_id=$3 AND body=$4 AND component_id IS NOT DISTINCT FROM $5::text',[id,taskId,actor.id,text,scope],tx))
   throw new ConflictException('留言请求已被使用');
  return {id};
 });
}

export async function cardReminders(actor:Actor,id:string){
 await card(actor,id,'personal_reminder');
 return many(`SELECT r.id,r.sender_name,r.body,r.created_at,r.handled_at,r.recipient_id=$2 AS mine,a.display_name AS recipient_name
  FROM task_card_reminders r JOIN accounts a ON a.id=r.recipient_id
  WHERE r.task_id=$1 AND (r.recipient_id=$2 OR r.sender_id=$2) ORDER BY r.created_at DESC,r.id DESC LIMIT 50`,[id,actor.id]);
}
export async function sendCardReminder(actor:Actor,taskId:string,body:any){
 const {id,text}=input(body),recipientId=body.recipient_id;
 if(!uuid(recipientId)||recipientId===actor.id)throw new BadRequestException('请选择另一位接收人');
 return db.transaction(async tx=>{
  const task=await card(actor,taskId,'personal_reminder',tx);
  const recipient=await one<Actor>('SELECT id,display_name,identity,role,org_unit FROM accounts WHERE id=$1 AND deleted_at IS NULL',[recipientId],tx);
  if(!recipient||!await taskVisible(recipient,task,tx))throw new BadRequestException('接收人无法访问该任务');
  const result=await one(`INSERT INTO task_card_reminders(id,task_id,sender_id,sender_name,recipient_id,body) VALUES($1,$2,$3,$4,$5,$6)
   ON CONFLICT DO NOTHING RETURNING id`,[id,taskId,actor.id,actor.display_name,recipientId,text],tx);
  if(!result){
   if(!await one('SELECT id FROM task_card_reminders WHERE id=$1 AND task_id=$2 AND sender_id=$3 AND recipient_id=$4 AND body=$5',[id,taskId,actor.id,recipientId,text],tx))
    throw new ConflictException('提醒请求已被使用');
   return {id};
  }
  const source=randomUUID();
  await tx.query("INSERT INTO outbox_events(id,event_type,payload,processed_at) VALUES($1,'TaskCardReminder',$2,now())",[source,JSON.stringify({id})]);
  await tx.query(`INSERT INTO notifications(id,recipient_id,source_event_id,kind,title,body,href)
   VALUES($1,$2,$3,'reminder','收到一项任务提醒','打开任务查看提醒内容。',$4)`,[randomUUID(),recipientId,source,'/tasks/'+taskId]);
  await audit(tx,actor,'send_reminder','task',taskId,null,{reminder_id:id,recipient_id:recipientId});
  return {id};
 });
}
export async function handleCardReminder(actor:Actor,id:string){
 if(!uuid(id))throw new NotFoundException('提醒不存在');
 return db.transaction(async tx=>{
  const row=await one<any>('SELECT task_id,handled_at FROM task_card_reminders WHERE id=$1 AND recipient_id=$2 FOR UPDATE',[id,actor.id],tx);
  if(!row)throw new NotFoundException('提醒不存在');
  await assertTaskAccess(actor,row.task_id,false,tx);
  if(!row.handled_at){
   await tx.query('UPDATE task_card_reminders SET handled_at=now() WHERE id=$1',[id]);
   await tx.query(`UPDATE notifications SET read_at=COALESCE(read_at,now()) WHERE recipient_id=$1 AND source_event_id IN
    (SELECT id FROM outbox_events WHERE event_type='TaskCardReminder' AND payload->>'id'=$2)`,[actor.id,id]);
   await audit(tx,actor,'handle_reminder','task',row.task_id,null,{reminder_id:id});
  }
  return {handled:true};
 });
}
async function inboundCardReminders(actor:Actor,ids:string[]|null){
 const items=await filterTasks(actor,await many(`SELECT r.id AS reminder_id,r.sender_name,r.body AS reminder_body,r.created_at,r.handled_at,
  t.id,t.title,t.project_id,t.event_id,t.workspace,p.name AS project_name,e.canonical_name AS event_name
  FROM task_card_reminders r JOIN tasks t ON t.id=r.task_id JOIN projects p ON p.id=t.project_id LEFT JOIN events e ON e.id=t.event_id
  WHERE r.recipient_id=$1 AND (($2::uuid[] IS NULL AND r.handled_at IS NULL) OR r.id=ANY($2::uuid[]))
  AND t.deleted_at IS NULL AND p.deleted_at IS NULL
  AND (t.event_id IS NULL OR e.deleted_at IS NULL) ORDER BY r.created_at DESC,r.id DESC`,[actor.id,ids]));
 return items.map(({workspace,...item})=>item);
}
export const pendingCardReminders=(actor:Actor)=>inboundCardReminders(actor,null);
export const notificationCardReminders=(actor:Actor,ids:unknown[])=>ids.length?inboundCardReminders(actor,[...new Set(ids.filter(uuid))]):Promise.resolve([]);
