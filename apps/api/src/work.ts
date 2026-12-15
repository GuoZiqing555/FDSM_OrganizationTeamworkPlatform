import {isDeepStrictEqual} from 'node:util';
import {eventTaskKeys} from './task-catalog';
import {isActivityComponent,taskBinding,eventFieldTaskKeys} from '../../../packages/organization-assembly/catalog.cjs';
import {inTransaction} from './db';
import {sameDeadlineRule} from './deadline-policy';
import { applyTaskProgress,bindSingleComponent } from './task-progress';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { db, many, one, SqlClient } from './db';
import { Actor, audit, emit, requireRole } from './security';
import { hashText } from './analysis';
import { deadlineFor, ensureFallbackEvent, fallbackProject, fallbackEvent, validateAssignments } from './assistance';
import { assertTaskAccess, canReviewAssignment, effectiveDeadline, filterTasks, taskConfig, validateTaskBinding, taskVisible, validateTime, validateWorkspace, recordComponentEdits,appendPersonnelNames } from './task-features';
import {componentFeature,disabledFeature,enabledComponent,featureSettings,requireFeature,taskCardMode} from './feature-settings';
import {isVenueTask} from '../../../packages/organization-assembly/catalog.cjs';
import {pendingCardReminders,simpleCardType,simpleCardTypes} from './task-card-activity';
import {eventForMode,eventTimeForMode,storedEventTime} from './event-dates';
import { projectMemberships } from './departments';
import {semesterFields,withSemester} from './semesters';
import {assignedTo,needsReview,needsHandling} from './personal-tasks';
import {sameTerm} from './directory';
import {filterVisibleAssets} from './asset-access';
import {organizationPermissionCheck,requireOrganizationPermission} from './organization-permissions';
const assignmentIds=(task:any)=>[...new Set<string>([task?.assignee_account_id,...(task?.workspace?.assignee_ids||[]),
  ...(task?.workspace?.components||[]).filter((component:any)=>!['download','document','review'].includes(component.type))
   .flatMap((component:any)=>component.assignee_ids||[])].filter(Boolean))];

export type TimeSpec = { date?: { value?: string | null; certainty?: string }; time_of_day?: { start?: string | null; certainty?: string }; timezone?: string; original_text?: string };

function checkVersion(entity: any, expected: number | undefined) {
  if (expected === undefined || expected === null) throw new BadRequestException('需要 expected_version');
  if (entity.version !== Number(expected)) throw new ConflictException('对象已被其他人修改，请刷新后重试');
}

export async function listProjects(actor:Actor,workbench=false){
 const hideContainers=workbench&&featureSettings().workspace_mode==='three_level';
 const rows=await many<any>(`SELECT p.* FROM projects p WHERE p.deleted_at IS NULL AND (
  NOT $1::boolean OR NOT p.activity_container OR NULLIF(btrim(p.summary),'') IS NOT NULL
  OR EXISTS(SELECT 1 FROM events e WHERE e.project_id=p.id AND e.deleted_at IS NULL AND NOT e.project_assignment_pending)
  OR EXISTS(SELECT 1 FROM tasks t WHERE t.project_id=p.id AND t.event_id IS NULL AND t.deleted_at IS NULL)
  OR EXISTS(SELECT 1 FROM asset_project_relations r JOIN assets a ON a.id=r.asset_id WHERE r.project_id=p.id AND a.deleted_at IS NULL)
 ) ORDER BY p.created_at DESC`,[hideContainers]);
 const ids=await many<any>("SELECT t.project_id FROM tasks t LEFT JOIN events e ON e.id=t.event_id WHERE t.deleted_at IS NULL AND (t.event_id IS NULL OR e.deleted_at IS NULL) AND (t.assignee_account_id=$1 OR t.workspace->'assignee_ids' @> $2::jsonb)",[actor.id,JSON.stringify([actor.id])]);
 const memberships=await many<any>('SELECT d.* FROM person_appointments a JOIN persons p ON p.id=a.person_id JOIN department_terms d ON d.id=a.department_term_id WHERE p.account_id=$1 AND p.deleted_at IS NULL',[actor.id]);
 const componentTasks=await many<any>(`SELECT t.project_id FROM tasks t LEFT JOIN events e ON e.id=t.event_id WHERE t.deleted_at IS NULL AND (t.event_id IS NULL OR e.deleted_at IS NULL) AND EXISTS(SELECT 1 FROM jsonb_array_elements(COALESCE(t.workspace->'components','[]'::jsonb)) c WHERE c->'assignee_ids' @> $1::jsonb)`,[JSON.stringify([actor.id])]);
 const belongs=await projectMemberships(memberships);
 return rows.map(p=>({...withSemester(p),is_related:actor.role==='admin'||p.created_by===actor.id||memberships.some(m=>sameTerm(m,p)&&belongs(p,m.name))||ids.some(x=>x.project_id===p.id)||componentTasks.some(x=>x.project_id===p.id)}));
}

// A two-level workspace only needs the system activity when it has visible content.
// Never identify a system activity by its display name.
async function visibleActivityRows(actor:Actor,events:any[]){
 if(featureSettings().workspace_mode!=='two_level'||!events.some(event=>event.id===fallbackEvent))return events;
 const tasks=await many('SELECT id,project_id,event_id,workspace FROM tasks WHERE event_id=$1 AND deleted_at IS NULL',[fallbackEvent]);
 if((await filterTasks(actor,tasks)).length)return events;
 return events.filter(event=>event.id!==fallbackEvent||event.time_spec?.date?.value||event.time_spec?.time_of_day?.start||event.location_spec?.value);
}

export async function workspaceActivities(actor:Actor){
 const projects=await listProjects(actor);
 const projectIds=projects.map(p=>p.id);
  const [events,directTasks]=await Promise.all([
  many<any>(`SELECT id,project_id,canonical_name,event_type,time_spec,location_spec FROM events
   WHERE project_id=ANY($1::uuid[]) AND deleted_at IS NULL ORDER BY sort_order NULLS LAST,created_at,id`,[projectIds]),
  many(`SELECT project_id,workspace FROM tasks WHERE project_id=ANY($1::uuid[]) AND event_id IS NULL AND deleted_at IS NULL`,[projectIds]),
 ]);
 const byProject=new Map<string,typeof events>();
 for(const event of await visibleActivityRows(actor,events)){
  const siblings=byProject.get(event.project_id)||[];
  siblings.push(event);byProject.set(event.project_id,siblings);
 }
 const withDirectTasks=new Set((await filterTasks(actor,directTasks)).map(task=>task.project_id));
 const activities=projects.flatMap(project=>(byProject.get(project.id)||[]).map(event=>({
  ...eventForMode(event,'two_level'),name:event.canonical_name||'名称待定',project_name:project.name,
  semester_year:project.semester_year,semester_season:project.semester_season,owner_org_unit:project.owner_org_unit,
  related_departments:project.related_departments,is_related:project.is_related,is_ended:project.is_ended,
  ended_automatically:project.ended_automatically,
 })));
 const standalone_projects=projects.filter(p=>withDirectTasks.has(p.id)||!byProject.has(p.id)&&!(p.id===fallbackProject&&featureSettings().workspace_mode==='two_level'));
 return {activities,standalone_projects};
}

export async function createWorkspaceProject(actor:Actor,body:any){
 requireRole(actor,'admin','manager','teacher','staff');
 return db.transaction(async tx=>{
  const mode=featureSettings().workspace_mode;
  if(body.expected_workspace_mode!==undefined&&body.expected_workspace_mode!==mode){
   throw new ConflictException('工作台展示模式已变更，请重新打开新建项目');
  }
  const project=await createProject(actor,body,tx);
  if(mode==='three_level')return project;
  const event=await createSingleWorkspaceEvent(actor,project,body,tx);
  return {...project,event_id:event.id};
 });
}

export async function createSingleWorkspaceEvent(actor:Actor,project:{id:string;name:string},body:any,tx:SqlClient){
 const type=body.event_type??'offline_activity';
 if(!['offline_activity','online_activity','milestone'].includes(type))throw new BadRequestException('活动类型无效');
 if(body.event_name!==undefined&&(typeof body.event_name!=='string'||!body.event_name.trim()||body.event_name.length>120))
  throw new BadRequestException('活动名称应为 1 至 120 个字');
 return createEvent(actor,{project_id:project.id,canonical_name:body.event_name?.trim()||project.name,event_type:type,
  ...(body.event_date?{time_spec:{date:{value:body.event_date,certainty:'confirmed'}}}:{})},tx);
}

export async function projectDetail(actor: Actor, id: string) {
  const project = await one('SELECT * FROM projects WHERE id=$1 AND deleted_at IS NULL', [id]);
  if (!project) throw new NotFoundException('项目不存在');
  const {workspace_mode}=featureSettings();
  const events = await many<any>(`SELECT * FROM events WHERE project_id=$1 AND deleted_at IS NULL
   AND ($2::boolean OR NOT project_assignment_pending) ORDER BY sort_order NULLS LAST,created_at`,[id,workspace_mode==='two_level']);
  const tasks = await many('SELECT t.*,w.current_state AS workflow_state FROM tasks t LEFT JOIN workflow_instances w ON w.task_id=t.id WHERE t.project_id=$1 AND t.deleted_at IS NULL ORDER BY t.created_at', [id]);
  return { ...withSemester(project), events:events.map(event=>eventForMode(event,workspace_mode)), tasks:await filterTasks(actor,tasks.filter((t:any)=>!t.event_id||events.some(e=>e.id===t.event_id))) };
}

export async function createProject(actor: Actor, body: any, tx: SqlClient = db, sourceId: string | null = null, proposalId: string | null = null):Promise<any> {
  if(tx===db)return db.transaction(transaction=>createProject(actor,body,transaction,sourceId,proposalId));
  requireRole(actor, 'admin', 'manager', 'teacher','staff');
  const name = String(body.name || '').trim();
  if (!name) throw new BadRequestException('项目名称不能为空');
  if(body.related_departments!==undefined&&(!Array.isArray(body.related_departments)||body.related_departments.length>50||body.related_departments.some((d:any)=>typeof d!=='string'||d.length>100)))throw new BadRequestException('关联部门无效');
  const id = randomUUID();
  const term=semesterFields(body);
  const owner_org_unit = body.owner_org_unit || null;
  const requestedRelated = Array.isArray(body.related_departments) ? body.related_departments : [];
  const related_departments = [...new Set(requestedRelated)];
  const value = { id, name, status: term.completion_override===true?(body.status==='archived'?'archived':'completed'):term.completion_override===false&&['completed','archived'].includes(body.status)?'active':body.status || 'planning', owner_org_unit, summary: body.summary || null,...term };
  await tx.query('INSERT INTO projects(id,name,status,owner_org_unit,summary,created_by) VALUES($1,$2,$3,$4,$5,$6)',
    [id, value.name, value.status, value.owner_org_unit, value.summary, actor.id]);
  await tx.query('UPDATE projects SET related_departments=$2 WHERE id=$1',[id,JSON.stringify(related_departments)]);
  await tx.query('UPDATE projects SET semester_year=$2,semester_season=$3,completion_override=$4 WHERE id=$1',[id,term.semester_year,term.semester_season,term.completion_override]);
  await audit(tx, actor, 'create', 'project', id, null, value, sourceId, proposalId);
  await emit(tx, 'ProjectCreated', { id });
  return { ...withSemester(value), version: 1 };
}

export async function updateProject(actor: Actor, id: string, body: any, transaction?:SqlClient) {
  requireRole(actor, 'admin', 'manager', 'teacher','staff');
  const run=async (tx:SqlClient) => {
    const before = await one<any>('SELECT * FROM projects WHERE id=$1 AND deleted_at IS NULL FOR UPDATE', [id], tx);
    if (!before) throw new NotFoundException('项目不存在');
    if(before.system_key&&body.name&&body.name!==before.name)throw new BadRequestException('未分类目录不能改名');
    checkVersion(before, body.expected_version);
    if('name' in body&&!String(body.name||'').trim())throw new BadRequestException('项目名称不能为空');
    const term=semesterFields(body,before);
    if(before.organization_template_id&&(term.semester_year!==before.semester_year||term.semester_season!==before.semester_season)){
      // Coordinate term changes with template-based creation.
      if(await one('SELECT 1 FROM projects WHERE organization_template_id=$1 AND semester_year=$2 AND semester_season=$3 AND id<>$4',
        [before.organization_template_id,term.semester_year,term.semester_season,id],tx))
        throw new ConflictException('目标学期已有同一模板的项目');
    }
    const status='completion_override' in body&&term.completion_override!==before.completion_override?(term.completion_override===true?'completed':term.completion_override===false?'active':'planning'):body.status??before.status;
    const after = { ...before,...term, name: body.name ?? before.name, status,
      summary: body.summary ?? before.summary, owner_org_unit: body.owner_org_unit ?? before.owner_org_unit, version: before.version + 1 };
    await tx.query('UPDATE projects SET name=$2,status=$3,summary=$4,owner_org_unit=$5,version=$6,updated_at=now() WHERE id=$1',
      [id, after.name, after.status, after.summary, after.owner_org_unit, after.version]);
    await tx.query('UPDATE projects SET semester_year=$2,semester_season=$3,completion_override=$4 WHERE id=$1',[id,term.semester_year,term.semester_season,term.completion_override]);
    if('related_departments' in body){if(!Array.isArray(body.related_departments)||body.related_departments.some((x:any)=>typeof x!=='string'))throw new BadRequestException('部门无效');await tx.query('UPDATE projects SET related_departments=$2 WHERE id=$1',[id,JSON.stringify(body.related_departments)]);}
    await audit(tx, actor, 'update', 'project', id, before, {...after,related_departments:body.related_departments||before.related_departments});
    return withSemester(after);
  }; return transaction?run(transaction):db.transaction(run);
}

export async function reorderEvents(actor:Actor,projectId:string,body:any,transaction?:SqlClient,includePending=false){
  requireRole(actor,'admin','manager','teacher','staff');
  return inTransaction(transaction,async tx=>{
    if(!await one('SELECT id FROM projects WHERE id=$1 AND deleted_at IS NULL FOR UPDATE',[projectId],tx))throw new NotFoundException('项目不存在');
    const rows=await many<{id:string;project_assignment_pending:boolean}>('SELECT id,project_assignment_pending FROM events WHERE project_id=$1 AND deleted_at IS NULL ORDER BY sort_order NULLS LAST,created_at,id',[projectId],tx);
    const showPending=includePending||featureSettings().workspace_mode==='two_level';
    const visible=(event:typeof rows[number])=>showPending||!event.project_assignment_pending;
    const before=rows.filter(visible).map(e=>e.id),next=body.event_ids;
    if(JSON.stringify(before)!==JSON.stringify(body.expected_order))throw new ConflictException('节点顺序已变化，请刷新后重试');
    if(!Array.isArray(next)||next.length!==before.length||new Set(next).size!==next.length||next.some(id=>!before.includes(id)))throw new BadRequestException('节点顺序必须包含当前项目的全部有效节点');
    let index=0;
    for(const [position,event] of rows.entries()){
      const id=visible(event)?next[index++]:event.id;
      await tx.query('UPDATE events SET sort_order=$2,version=version+1,updated_at=now() WHERE id=$1 AND sort_order IS DISTINCT FROM $2',[id,position+1]);
    }
    await audit(tx,actor,'reorder_events','project',projectId,{event_ids:before},{event_ids:next});
    return {event_ids:next};
  });
}

export async function eventDetail(actor: Actor, id: string) {
  const event = await one<any>('SELECT * FROM events WHERE id=$1 AND deleted_at IS NULL', [id]);
  if (!event) throw new NotFoundException('活动不存在');
  if(!await one('SELECT id FROM projects WHERE id=$1 AND deleted_at IS NULL',[event.project_id]))throw new NotFoundException('项目不存在');
  const agenda = await many('SELECT * FROM event_agenda_items WHERE event_id=$1 AND deleted_at IS NULL ORDER BY sequence', [id]);
  const staffing = await many('SELECT s.*,a.display_name AS assignee_name FROM staffing_slots s LEFT JOIN accounts a ON a.id=s.assignee_account_id WHERE s.event_id=$1 AND s.deleted_at IS NULL ORDER BY s.role_key', [id]);
  const tasks = await many('SELECT t.*,w.current_state AS workflow_state FROM tasks t LEFT JOIN workflow_instances w ON w.task_id=t.id WHERE t.event_id=$1 AND t.deleted_at IS NULL ORDER BY t.created_at', [id]);
  const assets = await many('SELECT a.* FROM assets a JOIN asset_event_relations r ON r.asset_id=a.id WHERE r.event_id=$1 AND a.deleted_at IS NULL', [id]);
  const {workspace_mode}=featureSettings();
  return { ...eventForMode(event,workspace_mode), assignee_departments:[(await one<any>('SELECT owner_org_unit FROM projects WHERE id=$1',[event.project_id]))?.owner_org_unit].filter(Boolean), agenda, staffing, tasks:await filterTasks(actor,tasks), assets:await filterVisibleAssets(actor,assets) };
}

export async function createEvent(actor: Actor, body: any, tx: SqlClient = db, sourceId: string | null = null, proposalId: string | null = null): Promise<any> {
  requireRole(actor, 'admin', 'manager', 'teacher','staff');
  if (tx === db) return db.transaction(transaction => createEvent(actor, body, transaction, sourceId, proposalId));
  // Serialize insertion within a project, including calls from AI and templates.
  const project = await one<{id:string;system_key:string|null;new_in_transaction:boolean}>(
    'SELECT id,system_key,created_at=now() AS new_in_transaction FROM projects WHERE id=$1 AND deleted_at IS NULL FOR UPDATE',[body.project_id],tx);
  if (!project) throw new BadRequestException('项目不存在');
  const id = randomUUID();
  const mode=featureSettings().workspace_mode;
  const project_assignment_pending=mode==='two_level'&&!project.system_key;
  const time = storedEventTime(body.time_spec || { date: { certainty: 'unknown' } },mode);
  if(body.event_type!==undefined&&(typeof body.event_type!=='string'||body.event_type.length>80))throw new BadRequestException('节点类型无效');
  if(body.task_preset!==undefined&&!['none','offline','online'].includes(body.task_preset))throw new BadRequestException('任务预设无效');
  validateTime(time);
  const location = body.location_spec || { certainty: 'unknown' };
  const maximum = await one<any>('SELECT COALESCE(MAX(sort_order),0) AS value FROM events WHERE project_id=$1', [body.project_id], tx);
  let sortOrder = Number(maximum?.value || 0) + 1;
  if (body.insert_before_event_id) {
    if (typeof body.insert_before_event_id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.insert_before_event_id)) throw new BadRequestException('插入位置无效');
    const target = await one<any>('SELECT id,sort_order FROM events WHERE id=$1 AND project_id=$2 AND deleted_at IS NULL', [body.insert_before_event_id, body.project_id], tx);
    if (!target) throw new BadRequestException('插入位置对应的活动不存在');
    sortOrder = Number(target.sort_order || 1);
    await tx.query('UPDATE events SET sort_order=sort_order+1 WHERE project_id=$1 AND sort_order >= $2', [body.project_id, sortOrder]);
  }
  await tx.query('INSERT INTO events(id,project_id,canonical_name,event_type,time_spec,location_spec,status,readiness,sort_order,project_assignment_pending) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
    [id, body.project_id, body.canonical_name || null, body.event_type || 'offline_activity', JSON.stringify(time), JSON.stringify(location), body.status || 'planning', body.readiness || 'partial', sortOrder,project_assignment_pending]);
  if(project_assignment_pending&&project.new_in_transaction)
   await tx.query('UPDATE projects SET activity_container=true WHERE id=$1',[project.id]);
  const result = { id, project_id: body.project_id, canonical_name: body.canonical_name || null, event_type:body.event_type||'offline_activity', time_spec: time, location_spec: location, version: 1, sort_order: sortOrder,project_assignment_pending };
  await audit(tx, actor, 'create', 'event', id, null, result, sourceId, proposalId);
  await emit(tx, 'EventChanged', { id });
  const preset=body.task_preset??(body.offline_defaults?'offline':'none');
  if(preset!=='none') {
    for(const key of eventTaskKeys[preset==='online'?'online':'offline']) {
      const names:Record<string,string>={leaders:'出席领导老师',date:'日期',time:'具体时间',venue:'地址',notice:'通知'};
      await createTask(actor,{project_id:body.project_id,event_id:id,title:names[key]||'报名链接',template_key:key},tx,sourceId,proposalId);
    }
  }
  if(body.name_tentative)await tx.query('UPDATE events SET name_tentative=true WHERE id=$1',[id]);
  return result;
}

function eventTaskState(kind:string,event:any){
 const field=taskBinding(kind)?.eventField;
 const part=field==='location'?event?.location_spec:field==='date'?event?.time_spec?.date:event?.time_spec?.time_of_day;
 return !(part?.value||part?.start)?'todo':part.certainty==='tentative'?'in_progress':'done';
}

export async function updateEvent(actor: Actor, id: string, body: any, transaction?:SqlClient, sourceId:string|null=null, proposalId:string|null=null) {
  requireRole(actor, 'admin', 'manager', 'teacher','staff');
  const run=async (tx:SqlClient) => {
    const before = await one<any>('SELECT e.* FROM events e JOIN projects p ON p.id=e.project_id WHERE e.id=$1 AND e.deleted_at IS NULL AND p.deleted_at IS NULL FOR UPDATE OF e', [id], tx);
    if (!before) throw new NotFoundException('活动不存在');
    if(id===fallbackEvent&&body.canonical_name&&body.canonical_name!==before.canonical_name)throw new BadRequestException('未分类目录不能改名');
    checkVersion(before, body.expected_version);
    const mode=featureSettings().workspace_mode;
    const after = { ...before, canonical_name: 'canonical_name' in body?body.canonical_name:before.canonical_name,
      time_spec: body.time_spec==null?before.time_spec:storedEventTime(body.time_spec,mode,before.time_spec), location_spec: body.location_spec ?? before.location_spec,
      status: body.status ?? before.status, event_type:body.event_type??before.event_type, version: before.version + 1 };
    if(typeof after.event_type!=='string'||after.event_type.length>80)throw new BadRequestException('节点类型无效');
    validateTime(after.time_spec);
    if('name_tentative' in body)await tx.query('UPDATE events SET name_tentative=$2 WHERE id=$1',[id,!!body.name_tentative]);
    await tx.query('UPDATE events SET canonical_name=$2,time_spec=$3,location_spec=$4,status=$5,version=$6,event_type=$7,updated_at=now() WHERE id=$1',
      [id, after.canonical_name, JSON.stringify(after.time_spec), JSON.stringify(after.location_spec), after.status, after.version,after.event_type]);
    await audit(tx, actor, 'update', 'event', id, before, after,sourceId,proposalId);
    if(body.sync_relative_deadlines||!isDeepStrictEqual(before.time_spec,after.time_spec)){
      const inheriting=await many<any>("SELECT * FROM tasks WHERE event_id=$1 AND deleted_at IS NULL AND (deadline_spec->>'mode' IN ('event','previous_workday') OR deadline_spec='{}'::jsonb OR ($2::boolean AND deadline_spec->>'mode'='relative' AND COALESCE((deadline_spec->>'locked')::boolean,false)=false))",[id,!!body.sync_relative_deadlines],tx);
      for(const task of inheriting){const spec=await deadlineFor(effectiveDeadline(task.deadline_spec,after.time_spec.date?.value),after,tx);await tx.query('UPDATE tasks SET deadline_spec=$2,version=version+1 WHERE id=$1',[task.id,JSON.stringify(spec)]);await emit(tx,'TaskChanged',{id:task.id});}
    }
    const synced=await many<any>("SELECT * FROM tasks WHERE event_id=$1 AND deleted_at IS NULL AND workspace->>'template_key' = ANY($2::text[])",[id,eventFieldTaskKeys],tx);
    for(const task of synced){
      if(task.workspace.state_manual)continue;
      const state=eventTaskState(task.workspace.template_key,after);
      if(state===task.workspace.state)continue;
      const workspace={...task.workspace,state};
      await tx.query('UPDATE tasks SET workspace=$2,version=version+1,updated_at=now() WHERE id=$1',[task.id,JSON.stringify(workspace)]);
      await emit(tx,'TaskChanged',{id:task.id});
    }
    await emit(tx, 'EventChanged', { id });
    const beforeDate = before.time_spec?.date?.value || null;
    const afterDate = after.time_spec?.date?.value || null;
    let deadlineProposalId: string | null = null;
    if (!proposalId && !body.sync_relative_deadlines && afterDate && afterDate !== beforeDate) {
      const tasks = await many<any>('SELECT * FROM tasks WHERE event_id=$1 AND deleted_at IS NULL', [id], tx);
      const adjustments = tasks.filter(t => t.deadline_spec?.mode === 'relative' && !t.deadline_spec?.locked && typeof t.deadline_spec?.offset_days === 'number');
      if (adjustments.length) {
        const sourceId = randomUUID();
        deadlineProposalId = randomUUID();
        const content = `活动日期由 ${beforeDate || '待定'} 调整为 ${afterDate}；请确认相对截止时间。`;
        await tx.query('INSERT INTO sources(id,kind,title,content_text,sha256,status,created_by) VALUES($1,$2,$3,$4,$5,$6,$7)',
          [sourceId, 'system', '活动日期变更', content, hashText(content), 'ready', actor.id]);
        await tx.query('INSERT INTO source_paragraphs(source_id,anchor,text) VALUES($1,$2,$3)', [sourceId,'P001',content]);
        await tx.query('INSERT INTO proposals(id,source_id,title) VALUES($1,$2,$3)', [deadlineProposalId, sourceId, '相对截止日期调整']);
        const [year,month,day] = String(afterDate).split('-').map(Number);
        for (const [index, task] of adjustments.entries()) {
          const effective = new Date(Date.UTC(year,month-1,day+task.deadline_spec.offset_days)).toISOString().slice(0,10);
          await tx.query(`INSERT INTO proposal_items(id,proposal_id,sequence,kind,label,payload,evidence,confidence,risk_level,depends_on,target_id,base_entity_version)
            VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
            [randomUUID(), deadlineProposalId, index+1, 'task.update', `调整「${task.title}」截止日期：${effective}`,
              JSON.stringify({ target_id:task.id, base_entity_version:task.version, before:{deadline_spec:task.deadline_spec}, patch:{deadline_spec:{...task.deadline_spec,effective_date:effective}} }),
              JSON.stringify(['P001']), 1, 'medium', JSON.stringify([]), task.id, task.version]);
        }
      }
    }
    return { ...eventForMode(after,mode), deadline_proposal_id: deadlineProposalId };
  }; return transaction?run(transaction):db.transaction(run);
}

export async function saveEventAgenda(actor:Actor,eventId:string,body:any,transaction?:SqlClient){
 requireRole(actor,'admin','manager','teacher','staff');
 if(!Array.isArray(body.items)||body.items.length>200)throw new BadRequestException('流程最多 200 项');
 const seen=new Set<string>();
 for(const item of body.items){
   if(!item||typeof item.title!=='string'||!item.title.trim()||item.title.length>300||item.notes&&typeof item.notes!=='string'||item.start_time_of_day&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(item.start_time_of_day))throw new BadRequestException('请填写流程名称及有效时间');
   if(item.id){if(typeof item.id!=='string'||seen.has(item.id))throw new BadRequestException('流程记录重复');seen.add(item.id);}
 }
 return inTransaction(transaction,async tx=>{
   const event=await one<any>('SELECT e.* FROM events e JOIN projects p ON p.id=e.project_id WHERE e.id=$1 AND e.deleted_at IS NULL AND p.deleted_at IS NULL FOR UPDATE OF e',[eventId],tx);
   if(!event)throw new NotFoundException('活动不存在');checkVersion(event,body.expected_version);
   const previous=await many<any>('SELECT * FROM event_agenda_items WHERE event_id=$1 AND deleted_at IS NULL',[eventId],tx);
   if(body.items.some((i:any)=>i.id&&!previous.some(p=>p.id===i.id)))throw new BadRequestException('流程记录不属于此活动');
   for(const old of previous)if(!seen.has(old.id))await tx.query('UPDATE event_agenda_items SET deleted_at=now() WHERE id=$1',[old.id]);
   for(const [index,item] of body.items.entries()){
     if(item.id)await tx.query('UPDATE event_agenda_items SET sequence=$2,title=$3,start_time_of_day=$4,notes=$5 WHERE id=$1',[item.id,index+1,item.title.trim(),item.start_time_of_day||null,item.notes||null]);
     else await tx.query('INSERT INTO event_agenda_items(id,event_id,sequence,title,start_time_of_day,notes) VALUES($1,$2,$3,$4,$5,$6)',[randomUUID(),eventId,index+1,item.title.trim(),item.start_time_of_day||null,item.notes||null]);
   }
   await tx.query('UPDATE events SET version=version+1 WHERE id=$1',[eventId]);
   await audit(tx,actor,'update_agenda','event',eventId,previous,body.items);await emit(tx,'EventChanged',{id:eventId});
   const items=await many<any>('SELECT * FROM event_agenda_items WHERE event_id=$1 AND deleted_at IS NULL ORDER BY sequence',[eventId],tx);
   return {version:event.version+1,items};
 });
}

export async function addAgenda(actor: Actor, body: any, tx: SqlClient = db, sourceId: string | null = null, proposalId: string | null = null):Promise<any> {
  if(tx===db)return db.transaction(client=>addAgenda(actor,body,client,sourceId,proposalId));
  requireRole(actor, 'admin', 'manager', 'teacher','staff');
  const event=await one<any>('SELECT e.id FROM events e JOIN projects p ON p.id=e.project_id WHERE e.id=$1 AND e.deleted_at IS NULL AND p.deleted_at IS NULL FOR UPDATE OF e',[body.event_id],tx);
  if(!event)throw new NotFoundException('活动不存在');
  const id = randomUUID();
  await tx.query('INSERT INTO event_agenda_items(id,event_id,sequence,title,start_time_of_day,duration_min,duration_max,notes,evidence) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',
    [id, body.event_id, body.sequence, body.title, body.start_time_of_day || null, body.duration_min || null,
      body.duration_max || null, body.notes || null, JSON.stringify(body.evidence || [])]);
  await audit(tx, actor, 'create', 'agenda', id, null, body, sourceId, proposalId);
  await tx.query('UPDATE events SET version=version+1 WHERE id=$1',[body.event_id]);
  await emit(tx,'EventChanged',{id:body.event_id});
  return { id, ...body };
}

export async function addStaffing(actor: Actor, body: any, tx: SqlClient = db, sourceId: string | null = null, proposalId: string | null = null):Promise<any> {
  if(tx===db)return db.transaction(client=>addStaffing(actor,body,client,sourceId,proposalId));
  requireRole(actor, 'admin', 'manager', 'teacher','staff');
  if(typeof body.event_id!=='string'||typeof body.role_key!=='string'||!body.role_key.trim()||body.role_key.length>120)throw new BadRequestException('岗位信息无效');
  const event=await one<any>('SELECT e.id FROM events e JOIN projects p ON p.id=e.project_id WHERE e.id=$1 AND e.deleted_at IS NULL AND p.deleted_at IS NULL FOR UPDATE OF e',[body.event_id],tx);
  if(!event)throw new NotFoundException('活动不存在');
  const required=body.required_count===undefined?1:Number(body.required_count);
  if(!Number.isInteger(required)||required<1||required>100)throw new BadRequestException('岗位人数无效');
  const id = randomUUID();
  await tx.query('INSERT INTO staffing_slots(id,event_id,role_key,display_name,required_count,evidence) VALUES($1,$2,$3,$4,$5,$6)',
    [id, body.event_id, body.role_key, String(body.display_name||body.role_key).slice(0,200), required, JSON.stringify(body.evidence || [])]);
  await audit(tx, actor, 'create', 'staffing_slot', id, null, body, sourceId, proposalId);
  return { id, ...body, status: 'unfilled' };
}

export async function assignStaffing(actor: Actor, id: string, accountId: string) {
  requireRole(actor, 'admin', 'manager', 'teacher','staff');
  return db.transaction(async tx => {
    const before = await one<any>('SELECT * FROM staffing_slots WHERE id=$1 AND deleted_at IS NULL', [id], tx);
    if (!before) throw new NotFoundException('岗位不存在');
    const event=await one<any>('SELECT e.project_id FROM events e WHERE e.id=$1 AND e.deleted_at IS NULL',[before.event_id],tx);
    if(!event||!(await one('SELECT id FROM projects WHERE id=$1 AND deleted_at IS NULL',[event.project_id],tx)))throw new NotFoundException('活动不存在');
    const account = await one('SELECT id FROM accounts WHERE id=$1 AND deleted_at IS NULL', [accountId], tx);
    if (!account) throw new BadRequestException('人员账号不存在');
    await tx.query("UPDATE staffing_slots SET assignee_account_id=$2,status='filled' WHERE id=$1", [id, accountId]);
    await audit(tx, actor, 'assign', 'staffing_slot', id, before, { ...before, assignee_account_id: accountId, status: 'filled' });
    return { id, assignee_account_id: accountId, status: 'filled' };
  });
}

export async function taskDetail(actor: Actor, id: string) {
  await assertTaskAccess(actor,id);
  const task = await one<any>(`SELECT t.*,w.id AS workflow_id,w.current_state AS workflow_state,w.version AS workflow_version,
    assignee.display_name AS assignee_name,reviewer.display_name AS reviewer_name
    FROM tasks t LEFT JOIN workflow_instances w ON w.task_id=t.id
    LEFT JOIN accounts assignee ON assignee.id=t.assignee_account_id
    LEFT JOIN accounts reviewer ON reviewer.id=t.reviewer_account_id
    WHERE t.id=$1 AND t.deleted_at IS NULL`, [id]);
  if (!task) throw new NotFoundException('任务不存在');
  const history = task.workflow_id ? await many('SELECT * FROM workflow_history WHERE workflow_id=$1 ORDER BY created_at', [task.workflow_id]) : [];
  const assets = await many('SELECT a.* FROM assets a JOIN asset_task_relations r ON r.asset_id=a.id WHERE r.task_id=$1 AND a.deleted_at IS NULL', [id]);
  const rawEvent=task.event_id?await one<any>('SELECT * FROM events WHERE id=$1',[task.event_id]):null;
  const event=rawEvent?eventForMode(rawEvent,featureSettings().workspace_mode):null;
  const project=await one<any>('SELECT name,owner_org_unit FROM projects WHERE id=$1',[task.project_id]);
  const uploadsAll=await many(`SELECT a.id AS asset_id,COALESCE(v.original_filename,a.title) AS title,v.id AS version_id,v.version_no,v.created_at,v.mime,v.size_bytes,v.review_status,v.uploaded_by AS uploaded_by_id,v.gallery_excluded, (SELECT m.id FROM media_library m WHERE m.version_id=v.id ORDER BY m.id LIMIT 1) AS media_id,ur.component_id,ac.display_name AS uploaded_by_name,p.id AS uploaded_by_person_id
    FROM task_upload_records ur JOIN asset_versions v ON v.id=ur.version_id JOIN assets a ON a.id=v.asset_id
    LEFT JOIN accounts ac ON ac.id=v.uploaded_by LEFT JOIN persons p ON p.account_id=ac.id AND p.deleted_at IS NULL WHERE ur.task_id=$1 AND a.deleted_at IS NULL ORDER BY v.created_at DESC`,[id]);
  const visibleAssets=await filterVisibleAssets(actor,assets);const allowedAssetIds=new Set(visibleAssets.map((a:any)=>a.id));
  const manageGallery=await organizationPermissionCheck(actor,'gallery_manage');
  const uploads=uploadsAll.filter((u:any)=>allowedAssetIds.has(u.asset_id)).map((u:any)=>({...u,can_manage_gallery:manageGallery({ownerId:u.uploaded_by_id})}));
  const siblings=task.event_id?await filterTasks(actor,await many<any>('SELECT * FROM tasks WHERE event_id=$1 AND deleted_at IS NULL',[task.event_id])):[];
  const namecard_hint=task.workspace.template_key==='namecards'?siblings.filter(t=>['lecturer','leaders'].includes(t.workspace?.template_key)).map(t=>[t.notes,...(t.workspace.components||[]).filter((c:any)=>c.type==='text').map((c:any)=>c.text)].filter(Boolean).join('\n')).join('\n'):'';
  return { ...task, history, assets:visibleAssets,uploads,event,namecard_hint,project_name:project?.name,assignee_departments:[project?.owner_org_unit].filter(Boolean),can_edit:!['leader','guest'].includes(actor.role),can_manage_gallery:manageGallery(),viewer_id:actor.id };
}

export async function listTasks(actor: Actor, mine=false) {
  const condition = mine ? `AND (t.assignee_account_id=$1 OR t.reviewer_account_id=$1 OR t.workspace->'assignee_ids' @> jsonb_build_array($1::text) OR EXISTS(SELECT 1 FROM jsonb_array_elements(COALESCE(t.workspace->'components','[]'::jsonb)) c WHERE c->'assignee_ids' @> jsonb_build_array($1::text)) OR EXISTS(SELECT 1 FROM task_review_rounds rr JOIN task_review_recipients rp ON rp.round_id=rr.id WHERE rr.task_id=t.id AND rp.account_id=$1 AND rp.decision='pending' AND rr.status='pending'))` : '';
  return filterTasks(actor,await many(`SELECT t.id,t.version,t.project_id,t.event_id,t.title,t.deadline_spec,t.workspace,t.lifecycle_status,t.assignee_account_id,t.reviewer_account_id,t.created_at,t.updated_at,
    w.current_state AS workflow_state,p.name AS project_name,e.canonical_name AS event_name,
    EXISTS(SELECT 1 FROM task_review_rounds rr JOIN task_review_recipients rp ON rp.round_id=rr.id WHERE rr.task_id=t.id AND rr.status='pending' AND rp.account_id=$1 AND rp.decision='pending' AND EXISTS(SELECT 1 FROM jsonb_array_elements(t.workspace->'components') c WHERE c->>'id'=rr.component_id AND c->>'type'='review')) AS pending_review,
    a.display_name AS assignee_name,r.display_name AS reviewer_name
    FROM tasks t JOIN projects p ON p.id=t.project_id
    LEFT JOIN events e ON e.id=t.event_id
    LEFT JOIN workflow_instances w ON w.task_id=t.id
    LEFT JOIN accounts a ON a.id=t.assignee_account_id
    LEFT JOIN accounts r ON r.id=t.reviewer_account_id
    WHERE t.deleted_at IS NULL AND p.deleted_at IS NULL AND (t.event_id IS NULL OR e.deleted_at IS NULL) ${condition}
    ORDER BY pending_review DESC,t.updated_at DESC`,[actor.id]));
}

export async function personalTasks(actor:Actor){
 const [tasks,reminders,settings]=await Promise.all([listTasks(actor,true),pendingCardReminders(actor),featureSettings()]);
 const sort=(list:any[])=>list.sort((a,b)=>(a.deadline_spec?.effective_date||a.deadline_spec?.date?.value||'9999').localeCompare(b.deadline_spec?.effective_date||b.deadline_spec?.date?.value||'9999'));
 return {review:settings.review?sort(tasks.filter(t=>needsReview(t,actor.id))):[],
  handling:[...reminders,...sort(tasks.filter(t=>needsHandling(t,actor.id)))]};
}

export async function createTask(actor: Actor, body: any, tx: SqlClient = db, sourceId: string | null = null, proposalId: string | null = null, fromTemplate = false):Promise<any> {
  if(tx===db)return db.transaction(client=>createTask(actor,body,client,sourceId,proposalId,fromTemplate));
  requireRole(actor, 'admin', 'manager', 'teacher','staff');
  if(!body.project_id)body={...body,project_id:fallbackProject,event_id:fallbackEvent};
  if(!body.event_id&&body.project_id===fallbackProject)body={...body,event_id:fallbackEvent};
  if (!String(body.title||'').trim()) throw new BadRequestException('任务标题必填');
  if(body.project_id===fallbackProject&&body.event_id===fallbackEvent)await ensureFallbackEvent(tx);
  if(body.simple_kind!==undefined){
    if(taskCardMode()!=='simple')throw new ConflictException('任务卡片模式已变更，请重新打开添加窗口');
    const kind=body.simple_kind;
    if(!simpleCardType(kind))throw new BadRequestException('请选择有效的任务卡片类型');
    body={...body,template_key:kind==='upload'?'file':'note',workspace:{...body.workspace,
      components:[{id:randomUUID(),type:kind,label:simpleCardTypes[kind],state:'todo',assignee_ids:[],asset_ids:[]}]}};
  }
  const project = await one('SELECT id FROM projects WHERE id=$1 AND deleted_at IS NULL',[body.project_id],tx);
  if (!project) throw new BadRequestException('项目不存在');
  if (body.event_id) {
    const event = await one('SELECT id FROM events WHERE id=$1 AND project_id=$2 AND deleted_at IS NULL FOR SHARE',[body.event_id,body.project_id],tx);
    if (!event) throw new BadRequestException('活动不属于当前项目');
  }
  if (body.assignee_account_id) {
    const assignee = await one('SELECT id FROM accounts WHERE id=$1 AND deleted_at IS NULL',[body.assignee_account_id],tx);
    if (!assignee) throw new BadRequestException('执行者账号不存在');
  }
  const id = randomUUID();
  const workflowId = randomUUID();
  const config=taskConfig(body);
  if(taskCardMode()==='simple'&&!fromTemplate&&body.workspace?.components&&config.components?.some((c:any)=>!simpleCardType(c.type)))
    throw new ForbiddenException('简洁模式只可新增上传文件、留言板和提醒');
  if(taskCardMode()!=='simple'&&config.components?.some((c:any)=>isActivityComponent(c.type))&&!fromTemplate)
    throw new ForbiddenException('请在简洁模式中添加留言板或提醒');
  if(config.components?.some((c:any)=>componentFeature(c.type))){
    const settings=featureSettings();
    if(!fromTemplate){
      for(const c of config.components){
        const feature=componentFeature(c.type);
        if(feature&&!settings[feature]&&(body.workspace?.components||config.template_key==='document'))throw disabledFeature(feature);
      }
    }
    config.components=config.components.filter((c:any)=>enabledComponent(c.type,settings));
  }
  let workspace=recordComponentEdits(await appendPersonnelNames(config,body.assignee_account_id||null,tx),null,actor);
  workspace.removed_components=[];
  if(!await taskVisible(actor,{workspace},tx))throw new BadRequestException('保密标签必须保留自己的访问权限');
  const event=body.event_id?await one<any>('SELECT * FROM events WHERE id=$1',[body.event_id],tx):null;
  const deadline=await deadlineFor(effectiveDeadline(body.deadline_spec||{mode:workspace.template_key==='security'?'previous_workday':'event'},event?.time_spec?.date?.value),event,tx);
  if(workspace.state)workspace.state_manual=true;
  if(workspace.auto_after_event&&!workspace.state_manual){const time=eventTimeForMode(event?.time_spec,featureSettings().workspace_mode);const end=time?.end_date?.value||time?.date?.value;workspace.state=end&&Date.parse(`${end}T${time?.time_of_day?.end||'23:59'}:00+08:00`)<=Date.now()?'todo':'not_needed';}
  if(taskBinding(workspace.template_key)?.eventField&&!workspace.state_manual){
    workspace.state=eventTaskState(workspace.template_key,event);
  }
  if(!workspace.state&&(workspace.components||[]).some((c:any)=>c.type==='text'&&c.text?.trim()))workspace.state='in_progress';
  workspace=bindSingleComponent(workspace);
  await tx.query('INSERT INTO tasks(id,project_id,event_id,title,task_type,lifecycle_status,deadline_spec,assignee_account_id,notes) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',
    [id, body.project_id, body.event_id || null, body.title, body.task_type || 'action', 'planned', JSON.stringify(deadline), body.assignee_account_id || null, body.notes || null]);
  await tx.query('UPDATE tasks SET workspace=$2 WHERE id=$1',[id,JSON.stringify(workspace)]);
  await validateAssignments(actor,id,body.project_id,null,workspace,tx);
  await tx.query('INSERT INTO workflow_instances(id,task_id,current_state) VALUES($1,$2,$3)', [workflowId, id, 'todo']);
  const result = { id, workflow_id: workflowId, ...body, lifecycle_status: 'planned', workflow_state: 'todo', version: 1 };
  await audit(tx, actor, 'create', 'task', id, null, result, sourceId, proposalId);
  await emit(tx, 'TaskChanged', { id, assignment:{before:[],after:assignmentIds({...body,workspace})} });
  return result;
}

export async function updateTask(actor: Actor, id: string, body: any, transaction?:SqlClient, sourceId:string|null=null, proposalId:string|null=null,deadlineSource?:'recommendation') {
  const run=async (tx:SqlClient) => {
    // Event time edits update child tasks. Always lock in that same order to
    // avoid task -> event / event -> task deadlocks in concurrent edits.
    await tx.query('SELECT id FROM events WHERE id=(SELECT event_id FROM tasks WHERE id=$1) FOR UPDATE',[id]);
    await tx.query('SELECT id FROM tasks WHERE id=$1 FOR UPDATE',[id]);
    const before = await assertTaskAccess(actor,id,true,tx);
    if (!before) throw new NotFoundException('任务不存在');
    checkVersion(before, body.expected_version);
    if('title' in body&&!String(body.title||'').trim())throw new BadRequestException('任务名称不能为空');
    // The task row lock above also serializes transitions into and out of review.
    if ('reviewer_account_id' in body && body.reviewer_account_id !== before.reviewer_account_id
        && !canReviewAssignment(actor,before.reviewer_account_id)) {
      const pending = await one("SELECT 1 FROM workflow_instances WHERE task_id=$1 AND current_state='in_review'",[id],tx);
      if (pending) throw new ForbiddenException('此任务已指定其他审核者');
    }
    if(('project_id' in body&&body.project_id!==before.project_id)||('event_id' in body&&(body.event_id||null)!==before.event_id))throw new BadRequestException('不能通过修改任务直接移动所属项目或活动，请在目标活动中新建任务');
    let workspace=recordComponentEdits({...before.workspace,...('workspace' in body?validateWorkspace(body.workspace):{})},before.workspace,actor);
    // Removing a component must not strand its documents, uploads or reviews.
    // Keep a server-owned snapshot under the same id so restoring rebinds them.
    if(workspace.template_key!==before.workspace?.template_key)throw new BadRequestException('不能更改已有任务的预设');
    const previousComponents=before.workspace?.components||[];
    if(body.workspace?.components){
      const settings=featureSettings();
      const venue=isVenueTask(before);
      // Hidden components keep their server-side data even if the submitted form omits them.
      const next=workspace.components.filter((c:any)=>{
        const existing=[...previousComponents,...(before.workspace?.removed_components||[])].some(old=>old.id===c.id&&old.type===c.type);
        if(venue&&!existing)throw new ForbiddenException('请直接编辑活动地点');
        if(settings.task_card_mode==='simple'&&!simpleCardType(c.type)&&!existing)
          throw new ForbiddenException('简洁模式只可新增上传文件、留言板和提醒');
        if(isActivityComponent(c.type)&&settings.task_card_mode==='full'&&
          !existing)
          throw new ForbiddenException('请在简洁模式中添加留言板或提醒');
        const feature=componentFeature(c.type);
        if(!feature||settings[feature])return true;
        if(!previousComponents.some((old:any)=>old.id===c.id&&old.type===c.type))throw disabledFeature(feature);
        return false;
      });
      previousComponents.forEach((old:any,index:number)=>{
        if(!enabledComponent(old.type,settings)){
          if(next.some((c:any)=>c.id===old.id))throw new BadRequestException('请勿更改已有组件类型');
          next.splice(index,0,old);
        }
      });
      if(next.length>100)throw new BadRequestException('组件最多 100 项');
      validateTaskBinding(workspace.template_key,next,previousComponents);
      workspace.components=next;
    }
    for(const c of workspace.components||[]){const old=previousComponents.find((p:any)=>p.id===c.id);if(old&&old.type!==c.type)throw new BadRequestException('请新建不同类型的组件，不要改变已有组件类型');}
    workspace.removed_components=[...(before.workspace?.removed_components||[]),...previousComponents.filter((c:any)=>!workspace.components?.some((n:any)=>n.id===c.id)).map((c:any)=>({...c,removed_at:new Date().toISOString()}))].filter((c:any)=>!workspace.components?.some((n:any)=>n.id===c.id));
    const retiredById=new Map<string,any>((before.workspace?.removed_components||[]).map((c:any)=>[c.id,c] as [string,any]));
    for(const c of workspace.components||[]){const retired=retiredById.get(c.id);if(retired&&retired.type!==c.type)throw new BadRequestException('已移除组件只能按原类型恢复，请新建其他类型组件');}
    if(workspace.removed_components.length>1000)throw new BadRequestException('已移除组件记录过多，请拆分任务');
    const manualState=body.workspace?.state!==undefined&&body.workspace.state!==before.workspace.state;
    if(manualState)workspace.state_manual=true;
    workspace=bindSingleComponent(workspace);
    await validateAssignments(actor,id,before.project_id,before.workspace,workspace,tx);
    const mainResponsible='assignee_account_id' in body?body.assignee_account_id:before.assignee_account_id;
    workspace=recordComponentEdits(await appendPersonnelNames(workspace,mainResponsible,tx),before.workspace,actor);
    if(actor.role!=='admin'&&workspace.allowed_tags?.length&&!await taskVisible(actor,{workspace},tx))throw new BadRequestException('保密标签必须保留你自己的访问权限');
    const event=before.event_id?await one<any>('SELECT * FROM events WHERE id=$1 AND deleted_at IS NULL',[before.event_id],tx):null;
    if(body.event_location_spec||body.event_time_spec){
      if(!event)throw new BadRequestException('此任务没有关联活动');
      if(body.event_location_spec&&!isVenueTask(before))throw new BadRequestException('请通过地点任务设置活动地点');
      if(body.event_time_spec&&!(workspace.components||[]).some((c:any)=>['date','time'].includes(c.type)))throw new BadRequestException('此任务没有日期或时间组件');
      const fields={expected_version:body.event_expected_version,location_spec:body.event_location_spec,time_spec:body.event_time_spec};
      await updateEvent(actor,event.id,fields,tx,sourceId,proposalId);
      if(body.event_location_spec)event.location_spec=body.event_location_spec;
      if(body.event_time_spec)event.time_spec=body.event_time_spec;
    }
    workspace=applyTaskProgress(before.workspace,workspace,{activity:!!body.event_time_spec});
    // A pending review prevents automatic aggregation from completing
    // the task; an explicit manual choice of blue is still always respected.
    if(workspace.state==='done'&&before.workspace.state!=='done'&&!manualState&&featureSettings().review){
      const reviews=await many<any>('SELECT DISTINCT ON(component_id) component_id,status FROM task_review_rounds WHERE task_id=$1 ORDER BY component_id,created_at DESC',[id],tx);
      if(reviews.some(r=>r.status==='pending'&&workspace.components?.some((c:any)=>c.type==='review'&&c.id===r.component_id)))workspace.state='in_progress';
    }
    if(body.event_location_spec&&!workspace.state_manual)workspace.state=eventTaskState('venue',event);
    workspace=bindSingleComponent(workspace);
    if(body.workspace?.components)workspace.features={upload:workspace.components.some((c:any)=>c.type==='upload'),download:workspace.components.some((c:any)=>c.type==='download')};

    for (const key of ['assignee_account_id','reviewer_account_id']) {
      if (!(key in body) || body[key] === null) continue;
      const account = await one('SELECT id FROM accounts WHERE id=$1 AND deleted_at IS NULL',[body[key]],tx);
      if (!account) throw new BadRequestException('所选账号不存在');
    }
    let deadlineSpec=body.deadline_spec??before.deadline_spec;
    if(body.deadline_spec&&deadlineSource!=='recommendation'){
      const changed=!sameDeadlineRule(body.deadline_spec,before.deadline_spec)||body.deadline_spec.manual===true;
      deadlineSpec=changed?{...body.deadline_spec,manual:true,source:'manual'}:{...body.deadline_spec,manual:before.deadline_spec?.manual,source:before.deadline_spec?.source};
    }
    const after = { ...before, title: body.title ?? before.title, notes: 'notes' in body ? String(body.notes || '') : before.notes,
      workspace, deadline_spec: await deadlineFor(effectiveDeadline(deadlineSpec,event?.time_spec?.date?.value),event,tx),
      assignee_account_id: mainResponsible,
      reviewer_account_id: 'reviewer_account_id' in body ? body.reviewer_account_id : before.reviewer_account_id,
      version: (await one<any>('SELECT version FROM tasks WHERE id=$1',[id],tx)).version + 1 };
    await tx.query('UPDATE tasks SET title=$2,notes=$3,deadline_spec=$4,assignee_account_id=$5,reviewer_account_id=$6,version=$7,updated_at=now() WHERE id=$1',
      [id, after.title, after.notes, JSON.stringify(after.deadline_spec), after.assignee_account_id, after.reviewer_account_id, after.version]);
    await tx.query('UPDATE tasks SET workspace=$2 WHERE id=$1',[id,JSON.stringify(workspace)]);
    await audit(tx, actor, 'update', 'task', id, before, after,sourceId,proposalId);
    await emit(tx, 'TaskChanged', { id, assignment:{before:assignmentIds(before),after:assignmentIds(after)} });
    return after;
  }; return transaction?run(transaction):db.transaction(run);
}

const transitions: Record<string, string[]> = {
  todo: ['in_progress','cancelled'], in_progress:['in_review','done','cancelled'],
  in_review:['changes_requested','done'], changes_requested:['in_progress','in_review'], done:[],cancelled:[],
};

export async function transitionTask(actor: Actor, id: string, body: any) {
  return db.transaction(async tx => {
    await tx.query('SELECT id FROM tasks WHERE id=$1 FOR UPDATE',[id]);
    const task = await assertTaskAccess(actor,id,true,tx);
    const workflow = await one<any>('SELECT * FROM workflow_instances WHERE task_id=$1', [id], tx);
    if (!task || !workflow) throw new NotFoundException('任务不存在');
    checkVersion(task, body.expected_version);
    const to = String(body.to || '');
    if (!(transitions[workflow.current_state] || []).includes(to)) throw new BadRequestException('不允许的状态转移');
    if(to==='in_review'||workflow.current_state==='in_review')requireFeature('review');
    const isAssignee = task.assignee_account_id === actor.id;
    if (actor.role === 'leader') throw new BadRequestException('只读角色不能操作任务');
    if (actor.role === 'staff' && (!isAssignee || !['in_progress','in_review'].includes(to)))
      throw new BadRequestException('执行者只能推进自己的任务或提交审核');
    if (['done', 'changes_requested'].includes(to)) {
      requireRole(actor, 'admin', 'manager', 'teacher','staff');
      if (!canReviewAssignment(actor,task.reviewer_account_id))
        throw new ForbiddenException('此任务已指定其他审核者');
    }
    const lifecycle = to === 'done' ? 'completed' : to === 'cancelled' ? 'cancelled' : to === 'not_needed' ? 'cancelled' : 'active';
    await tx.query('UPDATE workflow_instances SET current_state=$2,version=version+1 WHERE id=$1', [workflow.id, to]);
    await tx.query("UPDATE tasks SET lifecycle_status=$2,workspace=jsonb_set(workspace,'{state}',$3::jsonb,true),version=version+1,updated_at=now() WHERE id=$1", [id, lifecycle, JSON.stringify(to)]);
    await tx.query('INSERT INTO workflow_history(id,workflow_id,from_state,to_state,actor_id,comment) VALUES($1,$2,$3,$4,$5,$6)',
      [randomUUID(), workflow.id, workflow.current_state, to, actor.id, body.comment || null]);
    await audit(tx, actor, 'transition', 'task', id, { lifecycle: task.lifecycle_status, workflow: workflow.current_state }, { lifecycle, workflow: to });
    await emit(tx, 'TaskChanged', { id });
    return { id, lifecycle_status: lifecycle, workflow_state: to, version: task.version + 1 };
  });
}

export async function softDelete(actor: Actor, type: 'project' | 'event' | 'task' | 'asset', id: string, transaction?:SqlClient,sharedAuthorization=false) {
  const tables = { project: 'projects', event: 'events', task: 'tasks', asset: 'assets' };
  const run=async (tx:SqlClient) => {
    if(type==='event'||type==='task')requireRole(actor,'admin','manager','teacher','staff');
    if(id===fallbackProject||id===fallbackEvent)throw new BadRequestException('未分类目录不能删除');
    if(type==='task')await assertTaskAccess(actor,id,true,tx);
    const before = await one<any>(`SELECT * FROM ${tables[type]} WHERE id=$1 AND deleted_at IS NULL FOR UPDATE`, [id], tx);
    if (!before) throw new NotFoundException('对象不存在');
    if(type==='asset'&&!sharedAuthorization)await requireOrganizationPermission(actor,'asset_delete',tx,{ownerId:before.created_by});
    if(type==='project'&&!sharedAuthorization)await requireOrganizationPermission(actor,'project_delete',tx);
    await tx.query(`UPDATE ${tables[type]} SET deleted_at=now()${type==='asset'?'':',version=version+1'} WHERE id=$1`, [id]);
    await audit(tx, actor, 'soft_delete', type, id, before, { ...before, deleted_at: new Date().toISOString() });
    if (type === 'event') await emit(tx, 'EventChanged', { id });
    if (type === 'task') await emit(tx, 'TaskChanged', { id });
    return { id, deleted: true };
  }; return transaction?run(transaction):db.transaction(run);
}

export async function restore(actor: Actor, type: 'project' | 'event' | 'task' | 'asset', id: string,transaction?:SqlClient) {
  requireRole(actor, 'admin');
  const tables = { project: 'projects', event: 'events', task: 'tasks', asset: 'assets' };
  return inTransaction(transaction,async tx => {
    const before = await one<any>(`SELECT * FROM ${tables[type]} WHERE id=$1 AND deleted_at IS NOT NULL FOR UPDATE`, [id], tx);
    if (!before) throw new NotFoundException('回收站中没有此对象');
    if(type==='event' && !(await one('SELECT id FROM projects WHERE id=$1 AND deleted_at IS NULL',[before.project_id],tx)))
      throw new ConflictException('请先恢复所属项目');
    if(type==='task') {
      if(!(await one('SELECT id FROM projects WHERE id=$1 AND deleted_at IS NULL',[before.project_id],tx))) throw new ConflictException('请先恢复所属项目');
      if(before.event_id && !(await one('SELECT id FROM events WHERE id=$1 AND deleted_at IS NULL',[before.event_id],tx))) throw new ConflictException('请先恢复所属活动');
    }
    await tx.query(`UPDATE ${tables[type]} SET deleted_at=NULL${type==='asset'?'':',version=version+1'} WHERE id=$1`, [id]);
    await audit(tx, actor, 'restore', type, id, before, { ...before, deleted_at: null });
    if (type === 'event') await emit(tx, 'EventChanged', { id });
    if (type === 'task') await emit(tx, 'TaskChanged', { id });
    return { id, restored: true };
  });
}

export async function calendar(actor: Actor) {
  const {workspace_mode}=featureSettings();
  const visible = actor.role === 'staff' ? new Set((await listProjects(actor)).map((p:any)=>p.id)) : null;
  const events = (await many<any>('SELECT e.*,p.name AS project_name FROM events e JOIN projects p ON p.id=e.project_id WHERE e.deleted_at IS NULL AND p.deleted_at IS NULL ORDER BY e.created_at')).filter(e=>!visible||visible.has(e.project_id));
  const items = (await visibleActivityRows(actor,events)).map(event=>eventForMode(event,workspace_mode)).map(e => ({ type: 'event', id: e.id, project_id: e.project_id, project_name:e.project_name,
    label: e.canonical_name || '未命名活动', end_time:e.time_spec?.time_of_day?.end||null,
    date: e.time_spec?.date?.value || null, start_time: e.time_spec?.time_of_day?.start || null,
    end_date: e.time_spec?.end_date?.value || e.time_spec?.date?.value || null,
    location: e.location_spec?.value || null, certainty: e.time_spec?.date?.certainty || 'unknown' }));
  const tasks = await listTasks(actor);
  const dueTasks = tasks.filter(t => t.deadline_spec?.effective_date || t.deadline_spec?.date?.value).map(t => ({
    type:'task', id:t.id, project_id:t.project_id, event_id:t.event_id, is_mine:assignedTo(t,actor.id),label:t.title, workflow_state:t.workspace?.state||t.workflow_state,
    date:t.deadline_spec.effective_date || t.deadline_spec.date.value,
    start_time:t.deadline_spec?.start_time||null, end_time:t.deadline_spec?.end_time||null, end_date:t.deadline_spec?.end_date||null, location:null, certainty:t.deadline_spec.certainty||t.deadline_spec.date?.certainty||'unknown',
  }));
  return { dated: [...items.filter(x => x.date),...dueTasks].sort((a,b) => String(a.date).localeCompare(String(b.date))), pending: items.filter(x => !x.date) };
}
