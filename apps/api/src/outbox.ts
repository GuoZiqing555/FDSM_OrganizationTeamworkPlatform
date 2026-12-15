import { createHash,randomUUID } from 'node:crypto';
import {semesterRank,type Semester} from '../../../packages/organization-assembly/semesters.cjs';
import {semesterStructure,resolveAppointment,termIdentity} from './semester-structure';
import {linkedDepartment} from './departments';
import {meetsPermissionTier} from './permission-tiers';
import { db, many, one } from './db';
import {indexMedia} from './media';
import {reminderSettings} from './reminder-settings';
import {taskVisible} from './task-features';
import {featureSettings} from './feature-settings';
import {eventTimeForMode} from './event-dates';

async function notify(eventId: string, recipientId: string, title: string, body: string, href: string, kind='task') {
  await db.query(`INSERT INTO notifications(id,recipient_id,source_event_id,kind,title,body,href)
    VALUES($1,$2,$3,$7,$4,$5,$6) ON CONFLICT(source_event_id,recipient_id) DO NOTHING`,
    [randomUUID(),recipientId,eventId,title,body,href,kind]);
}

async function notifyOnce(recipientId:string,kind:string,title:string,body:string,href:string,scope:'day'|'all'='day'){
  const day=scope==='all'?null:shanghaiDay(new Date());
  const key=createHash('sha256').update(JSON.stringify([recipientId,kind,title,body,href,day])).digest('hex').slice(0,32);
  const source=key.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/,'$1-$2-$3-$4-$5');
  await db.transaction(async tx=>{
    if(!await one("SELECT id FROM reminder_settings WHERE id=1 AND (rules->>($1::text))::boolean FOR SHARE",[kind],tx))return;
    if(!await one('SELECT id FROM accounts WHERE id=$1 AND deleted_at IS NULL',[recipientId],tx))return;
    const exists=await one(`SELECT id FROM notifications WHERE recipient_id=$1 AND kind=$2 AND title=$3 AND body=$4 AND href=$5
      AND ($6::date IS NULL OR (created_at AT TIME ZONE 'Asia/Shanghai')::date=$6::date) LIMIT 1`,[recipientId,kind,title,body,href,day],tx);
    if(exists)return;
    await tx.query("INSERT INTO outbox_events(id,event_type,payload,processed_at) VALUES($1,'ScheduledNotification',$2,now()) ON CONFLICT DO NOTHING",[source,JSON.stringify({recipient_id:recipientId,kind,title})]);
    await tx.query(`INSERT INTO notifications(id,recipient_id,source_event_id,kind,title,body,href) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(source_event_id,recipient_id) DO NOTHING`,[randomUUID(),recipientId,source,kind,title,body,href]);
  });
}

async function notifyTaskOnce(task:any,recipientId:string,kind:string,title:string,body:string,scope:'day'|'all'='day'){
 const recipient=await one<any>('SELECT id,role,identity FROM accounts WHERE id=$1 AND deleted_at IS NULL',[recipientId]);
 if(recipient&&await taskVisible(recipient,task))await notifyOnce(recipientId,kind,title,body,taskHref(task),scope);
}

async function reminderRoster(term:Semester){
 const structure=await semesterStructure(term);
 const rows=await many<{id:string;department:string;position:string}>(`SELECT DISTINCT p.account_id AS id,d.name AS department,r.position
  FROM person_appointments r JOIN department_terms d ON d.id=r.department_term_id
  JOIN persons p ON p.id=r.person_id JOIN accounts a ON a.id=p.account_id
  WHERE d.semester_year=$1 AND d.semester_season=$2 AND p.deleted_at IS NULL AND a.deleted_at IS NULL AND p.status='active'`,
  [term.semester_year,term.semester_season]);
 return rows.flatMap(row=>{
  const match=resolveAppointment(structure,row);
  if(!match||!meetsPermissionTier(termIdentity([row],structure),'standard'))return [];
  return [{id:row.id,name:match.department.name,all:match.department.all_projects}];
 });
}

const taskState=(task:any)=>task.workspace?.state||task.workflow_state||'todo';
const isTodo=(task:any)=>['todo','unfilled','pending'].includes(taskState(task));
const taskPeople=(task:any)=>[task.assignee_account_id,...(task.workspace?.assignee_ids||[]),
  ...(task.workspace?.components||[]).filter((c:any)=>!['download','review','document'].includes(c.type)).flatMap((c:any)=>c.assignee_ids||[])].filter(Boolean);
const taskHref=(task:any)=>task.event_id?`/events/${task.event_id}?task=${task.id}`:`/projects/${task.project_id}?task=${task.id}`;
const dayFormatter=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'});
const shanghaiDay=(date:Date)=>dayFormatter.format(date);

export async function processScheduledNotifications(){
  const {rules}=await reminderSettings();
  const rosters=new Map<number,Awaited<ReturnType<typeof reminderRoster>>>();
  async function departmentRecipients(project:any){
   const key=semesterRank(project);
   if(!rosters.has(key))rosters.set(key,await reminderRoster(project));
   return [...new Set(rosters.get(key)!.filter(row=>linkedDepartment(project,row.name,row.all)).map(row=>row.id))];
  }
  const events=rules.event_approaching?await many<any>(`SELECT e.*,p.name AS project_name,p.owner_org_unit,p.related_departments,p.semester_year,p.semester_season FROM events e JOIN projects p ON p.id=e.project_id
    WHERE e.deleted_at IS NULL AND p.deleted_at IS NULL AND e.time_spec->'date'->>'value' IS NOT NULL`):[];
  const now=new Date(),today=Date.parse(shanghaiDay(now));
  for(const event of events){
    const days=(Date.parse(event.time_spec.date.value)-today)/86400000;
    if(![7,1,0].includes(days))continue;
    const recipients=await departmentRecipients(event);if(!recipients.length)continue;
    const label=days===7?'一周后':days===1?'明天':'今天';
    for(const id of recipients)await notifyOnce(id,'event_approaching',`活动提醒：${event.canonical_name||'未命名活动'}`,`活动将在${label}开始，请查看项目安排。`,`/events/${event.id}`);
  }
  if(!rules.key_deadline&&!rules.event_followup&&!rules.push_deadline)return;
  const {workspace_mode}=featureSettings();
  const tasks=await many<any>(`SELECT t.*,w.current_state AS workflow_state,e.canonical_name AS event_name,e.time_spec,p.name AS project_name,p.owner_org_unit,p.related_departments,p.semester_year,p.semester_season
    FROM tasks t LEFT JOIN workflow_instances w ON w.task_id=t.id JOIN events e ON e.id=t.event_id JOIN projects p ON p.id=t.project_id
    WHERE t.deleted_at IS NULL AND e.deleted_at IS NULL AND p.deleted_at IS NULL`);
  for(const task of tasks){
    const eventDate=task.time_spec?.date?.value;
    if(!eventDate||!isTodo(task))continue;
    const days=(Date.parse(eventDate)-today)/86400000;
    const endDay=eventTimeForMode(task.time_spec,workspace_mode)?.end_date?.value||eventDate;
    const eventOver=task.time_spec?.time_of_day?.end
      ?now.getTime()>=Date.parse(`${endDay}T${task.time_spec.time_of_day.end}:00+08:00`)
      :Date.parse(endDay)<today;
    const title=task.title||'';
    const template=task.workspace?.template_key;
    const isLocation=template==='venue'||template==='security'||template==='person-5'||template==='time';
    const isPhoto=template==='upload';
    const isFollowup=template==='post'||template==='news'||template==='person-3'||isPhoto;
    const ddl=task.deadline_spec?.effective_date||task.deadline_spec?.date?.value;
    const left=ddl?(Date.parse(ddl)-today)/86400000:NaN;
    const needsKey=rules.key_deadline&&[7,1,0].includes(days)&&isLocation&&!eventOver;
    const needsFollowup=rules.event_followup&&eventOver&&isFollowup;
    const needsPush=rules.push_deadline&&[2,1,0].includes(left)&&template==='post';
    if(!needsKey&&!needsFollowup&&!needsPush)continue;
    const dept=await departmentRecipients(task);
    if(needsKey){
      for(const id of dept)await notifyTaskOnce(task,id,'key_deadline',`关键事项待处理：${title}`,`「${task.event_name}」临近，但该事项仍是待办状态，请尽快处理。`);
    }
    if(needsFollowup){
      const recipients=[...new Set([...taskPeople(task),...dept])];
      for(const id of recipients)await notifyTaskOnce(task,id,'event_followup',`活动结束待处理：${title}`,`「${task.event_name}」已结束，请补充相关材料。`,'all');
    }
    if(needsPush){
      const recipients=[...new Set([...taskPeople(task),...dept])];for(const id of recipients)await notifyTaskOnce(task,id,'push_deadline',`推送截止提醒：${title}`,left===0?`「${title}」今天截止。`:`「${title}」还有${left}天截止。`);
    }
  }
}

let outboxRunning=false;
export async function processOutbox() {
  if(outboxRunning)return;
  outboxRunning=true;
  try {
  const events = await many<any>('SELECT * FROM outbox_events WHERE processed_at IS NULL ORDER BY created_at LIMIT 50');
  for (const event of events) {
    try {
      if(event.event_type==='AssetUploaded'||event.event_type==='MediaIndexRequested'){
        const asset=await one<any>('SELECT id,current_version_id FROM assets WHERE id=$1 AND deleted_at IS NULL',[event.payload.assetId]);
        if(asset){
          const versionId=event.payload.versionId||asset.current_version_id;
          const actor=await one<any>('SELECT a.* FROM accounts a JOIN asset_versions v ON v.uploaded_by=a.id WHERE v.id=$1',[versionId]);
          const tasks=await many<any>('SELECT t.id FROM asset_task_relations r JOIN tasks t ON t.id=r.task_id JOIN projects p ON p.id=t.project_id LEFT JOIN events e ON e.id=t.event_id WHERE r.asset_id=$1 AND t.deleted_at IS NULL AND p.deleted_at IS NULL AND (t.event_id IS NULL OR e.deleted_at IS NULL)',[asset.id]);
          if(actor)for(const task of tasks){if(!event.payload.taskId||event.payload.taskId===task.id)await indexMedia(actor,task.id,asset.id,versionId);}
        }
      }
      if (event.event_type === 'EventChanged') {
        const row = await one<any>('SELECT e.*,p.name AS project_name FROM events e JOIN projects p ON p.id=e.project_id WHERE e.id=$1 AND e.deleted_at IS NULL AND p.deleted_at IS NULL', [event.payload.id]);
        if (!row) await db.query("DELETE FROM calendar_projection WHERE source_type='event' AND source_id=$1", [event.payload.id]);
        else await db.query(`INSERT INTO calendar_projection(source_type,source_id,label,event_date,start_time,location,version)
          VALUES('event',$1,$2,$3,$4,$5,$6) ON CONFLICT(source_type,source_id) DO UPDATE SET
          label=excluded.label,event_date=excluded.event_date,start_time=excluded.start_time,
          location=excluded.location,version=excluded.version`,
          [row.id, row.canonical_name || `${row.project_name} · 未命名线下活动`, row.time_spec?.date?.value || null,
            row.time_spec?.time_of_day?.start || null, row.location_spec?.value || null, row.version]);
      }
      if (event.event_type === 'TaskChanged') {
        const row = await one<any>('SELECT * FROM tasks WHERE id=$1 AND deleted_at IS NULL', [event.payload.id]);
        const date = row?.deadline_spec?.effective_date || row?.deadline_spec?.date?.value || null;
        if (!row || !date) await db.query("DELETE FROM calendar_projection WHERE source_type='task' AND source_id=$1", [event.payload.id]);
        else await db.query(`INSERT INTO calendar_projection(source_type,source_id,label,event_date,start_time,location,version)
          VALUES('task',$1,$2,$3,NULL,NULL,$4) ON CONFLICT(source_type,source_id) DO UPDATE SET
          label=excluded.label,event_date=excluded.event_date,version=excluded.version`, [row.id,row.title,date,row.version]);
        if (row) {
          const workflow = await one<any>('SELECT current_state FROM workflow_instances WHERE task_id=$1', [row.id]);
          const href = `/tasks/${row.id}`;
          if (workflow?.current_state === 'in_review' && row.reviewer_account_id && row.reviewer_account_id !== row.assignee_account_id)
            await notify(event.id,row.reviewer_account_id,`待审核：${row.title}`,'任务已提交审核。',href,'review_pending');
          // Each outbox event carries its own change. Reading the latest audit
          // here incorrectly replayed the last assignment for every queued edit.
          const change=event.payload.assignment;
          if(change){
            const oldIds=new Set<string>(change.before),newIds=new Set<string>(change.after);
            for(const id of new Set([...oldIds,...newIds]))if(oldIds.has(id)!==newIds.has(id)){
              const recipient=await one<any>('SELECT id,role,identity FROM accounts WHERE id=$1 AND deleted_at IS NULL',[id]);
              if(!recipient)continue;
              const visible=await taskVisible(recipient,row);
              const assigned=newIds.has(id);
              if(assigned&&!visible)continue;
              await notify(event.id,id,visible?`${assigned?'新增负责':'取消负责'}：${row.title}`:'已取消一项负责安排',
                assigned?'你已被设为该任务的负责人。':'你已不再负责此项任务。',visible?href:'/notifications','assignment');
            }
          }
        }
      }
      await db.query('UPDATE outbox_events SET processed_at=now(),attempts=attempts+1 WHERE id=$1', [event.id]);
    } catch (error) {
      await db.query('UPDATE outbox_events SET attempts=attempts+1 WHERE id=$1', [event.id]);
      // A corrupt/unsupported archive should not permanently starve later
      // notifications. Original files and the failed job remain inspectable.
      if(['AssetUploaded','MediaIndexRequested'].includes(event.event_type)&&event.attempts>=2)await db.query('UPDATE outbox_events SET processed_at=now() WHERE id=$1',[event.id]);
      console.error('Outbox event failed', event.id, error);
    }
  }
  }finally{outboxRunning=false;}
}
