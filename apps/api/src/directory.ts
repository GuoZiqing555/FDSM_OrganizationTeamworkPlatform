import {BadRequestException,ConflictException,NotFoundException} from '@nestjs/common';
import {randomUUID} from 'node:crypto';
import {db,many,one,SqlClient} from './db';
import {Actor,audit,requireRole} from './security';
import {projectMemberships} from './departments';
import {currentSemester,semesterFields,semesterLabel} from './semesters';
import {filterTasks} from './task-features';
import {FEATURE_TAGS,featureTags,onlyVolunteer} from './identities';
import {semesterStructure,termIdentity} from './semester-structure';

export const PEOPLE_TAGS=FEATURE_TAGS;
export const sameTerm=(a:any,b:any)=>a.semester_year===b.semester_year&&a.semester_season===b.semester_season;
export const currentAppointments=(rows:any[],now=new Date())=>rows.filter(a=>sameTerm(a,currentSemester(now)));

export async function appointmentRows(tx:SqlClient=db){
 return many<any>(`SELECT a.id,a.person_id,a.department_term_id,a.position,d.name AS department,d.semester_year,d.semester_season
 FROM person_appointments a JOIN department_terms d ON d.id=a.department_term_id ORDER BY d.semester_year DESC,d.semester_season ASC,d.name,a.position`,[],tx);
}
export async function directoryPeople(actor:Actor,query:any={}){
 const rows=await many<any>(`SELECT a.id,p.id AS person_id,p.account_id,a.username,COALESCE(a.identity,p.identity) AS identity,COALESCE(a.display_name,p.display_name) AS display_name,a.role,p.version
 FROM persons p JOIN accounts a ON a.id=p.account_id WHERE p.deleted_at IS NULL AND p.status='active' AND a.deleted_at IS NULL ORDER BY display_name,p.id`);
 const allAppointments=await appointmentRows(),belongs=await projectMemberships(allAppointments),structure=await semesterStructure();
 const tags=await many<any>('SELECT pt.person_id,t.name FROM person_tags pt JOIN tags t ON t.id=pt.tag_id WHERE t.archived_at IS NULL');
 const projects=await many<any>('SELECT id,created_by,semester_year,semester_season,owner_org_unit,related_departments FROM projects WHERE deleted_at IS NULL');
 const tasks=await filterTasks(actor,await many<any>(`SELECT t.* FROM tasks t JOIN projects p ON p.id=t.project_id LEFT JOIN events e ON e.id=t.event_id WHERE t.deleted_at IS NULL AND p.deleted_at IS NULL AND (e.id IS NULL OR e.deleted_at IS NULL)`));
 const slots=await many<any>('SELECT s.assignee_account_id,e.id AS event_id,e.project_id FROM staffing_slots s JOIN events e ON e.id=s.event_id WHERE s.deleted_at IS NULL AND e.deleted_at IS NULL');
 const permittedTasks=new Set(tasks.map(t=>t.id));
 const activity=query.event?await one<{id:string;project_id:string}>(`SELECT e.id,e.project_id FROM events e JOIN projects p ON p.id=e.project_id
  WHERE e.id::text=$1 AND e.deleted_at IS NULL AND p.deleted_at IS NULL`,[query.event]):null;
 const reviewProjects=await many<any>('SELECT r.account_id,t.id AS task_id,t.project_id,t.event_id FROM task_review_recipients r JOIN task_review_rounds rr ON rr.id=r.round_id JOIN tasks t ON t.id=rr.task_id WHERE t.deleted_at IS NULL');
 return rows.map(p=>{
   const appointments=allAppointments.filter(a=>a.person_id===p.person_id).map(a=>({...a,semester_label:semesterLabel(a)}));
   const current=currentAppointments(appointments);
   const personalTags=tags.filter(t=>t.person_id===p.person_id).map(t=>t.name);
   const selected=query.semester_year?appointments.filter(a=>sameTerm(a,{semester_year:Number(query.semester_year),semester_season:query.semester_season})):appointments;
   const scoped=query.department?selected.filter(a=>a.department===query.department):selected;
   const project_ids=projects.filter(project=>{
     const membership=appointments.filter(a=>sameTerm(a,project));
     return membership.some(a=>belongs(project,a.department))
       ||!!p.account_id&&(project.created_by===p.account_id||tasks.some(t=>t.project_id===project.id&&[t.assignee_account_id,t.reviewer_account_id,...(t.workspace?.assignee_ids||[]),...(t.workspace?.components||[]).flatMap((c:any)=>c.assignee_ids||[])].includes(p.account_id))
         ||slots.some(s=>s.project_id===project.id&&s.assignee_account_id===p.account_id)||reviewProjects.some(r=>permittedTasks.has(r.task_id)&&r.project_id===project.id&&r.account_id===p.account_id));
   }).map(p=>p.id);
   const activityMember=!query.event||!!activity&&(!!p.account_id&&(
    tasks.some(t=>t.event_id===activity.id&&[t.assignee_account_id,t.reviewer_account_id,...(t.workspace?.assignee_ids||[]),
     ...(t.workspace?.components||[]).flatMap((c:any)=>c.assignee_ids||[])].includes(p.account_id))||
    slots.some(slot=>slot.event_id===activity.id&&slot.assignee_account_id===p.account_id)||
    reviewProjects.some(row=>row.event_id===activity.id&&row.account_id===p.account_id&&permittedTasks.has(row.task_id))
   ));
   const status=termIdentity(current,structure);
   return {...p,role:p.role==='admin'?'admin':status.role,identity:p.role==='admin'?'系统管理员':status.identity,org_unit:[...new Set(current.map(a=>a.department))].join('、'),appointments,current_appointments:current,personal_tags:personalTags,
     tags:personalTags,project_ids,
     matches:activityMember&&(!query.semester_year&&!query.department||scoped.length>0)&&(!query.tag||personalTags.includes(query.tag))&&(!query.identity||scoped.some(a=>a.position===query.identity)||(!query.semester_year&&(p.role==='admin'?'系统管理员':status.identity)===query.identity))&&(!(query.hide_volunteer_only==='true')||!onlyVolunteer(personalTags))};
 }).filter(p=>p.matches&&(!query.search||p.display_name.toLowerCase().includes(String(query.search).trim().toLowerCase()))&&(!query.project||p.project_ids.includes(query.project))).map(({matches,...p})=>p);
}
export async function resolvePerson(id:string,tx:SqlClient=db){
 const p=await one<any>("SELECT p.*,a.role,COALESCE(a.identity,p.identity) AS identity,COALESCE(a.display_name,p.display_name) AS display_name FROM persons p LEFT JOIN accounts a ON a.id=p.account_id WHERE (p.id=$1 OR p.account_id=$1) AND p.deleted_at IS NULL AND p.status='active' AND (p.account_id IS NULL OR (a.id IS NOT NULL AND a.deleted_at IS NULL))",[id],tx);
 if(!p)throw new NotFoundException('人员档案不存在');const {student_no,...publicPerson}=p;return publicPerson;
}
export async function personDirectoryDetail(actor:Actor,id:string){
 const person=await resolvePerson(id);
 const appointments=await appointmentRows();
 const tags=await many<any>('SELECT t.id,t.name,t.tag_type FROM person_tags p JOIN tags t ON t.id=p.tag_id WHERE p.person_id=$1 AND t.archived_at IS NULL',[person.id]);
 const projects=person.account_id?await many<any>(`SELECT DISTINCT p.id,p.name,p.semester_year,p.semester_season,p.owner_org_unit
   FROM projects p LEFT JOIN tasks t ON t.project_id=p.id AND t.deleted_at IS NULL
   LEFT JOIN events e ON e.project_id=p.id AND e.deleted_at IS NULL
   LEFT JOIN staffing_slots s ON s.event_id=e.id AND s.assignee_account_id=$1
   WHERE p.deleted_at IS NULL AND (p.created_by=$1 OR t.assignee_account_id=$1 OR t.reviewer_account_id=$1 OR t.workspace->'assignee_ids' @> jsonb_build_array($1::text) OR s.id IS NOT NULL) ORDER BY p.semester_year DESC,p.semester_season`,[person.account_id]):[];
 const media=person.account_id?await many<any>(`SELECT m.id,m.entry_name,m.kind,m.created_at,m.task_id,t.workspace,t.event_id,t.title AS task_name,p.id AS project_id,p.name AS project_name
   FROM media_library m JOIN tasks t ON t.id=m.task_id JOIN projects p ON p.id=t.project_id JOIN assets f ON f.id=m.asset_id LEFT JOIN events e ON e.id=t.event_id WHERE m.uploader_id=$1 AND m.removed_at IS NULL AND t.deleted_at IS NULL AND p.deleted_at IS NULL AND f.deleted_at IS NULL AND (t.event_id IS NULL OR e.deleted_at IS NULL) ORDER BY m.created_at DESC`,[person.account_id]):[];
 const portfolio=(await filterTasks(actor,media)).map(({workspace,...item}:any)=>item);
 const history=appointments.filter(a=>a.person_id===person.id).map(a=>({...a,semester_label:semesterLabel(a)})),current=currentAppointments(history);
 const status=termIdentity(current,await semesterStructure());
 return {...person,identity:person.role==='admin'?'系统管理员':status.identity,role:person.role==='admin'?'admin':status.role,org_unit:[...new Set(current.map(a=>a.department))].join('、'),tags,current_appointments:current,appointments:history,projects,portfolio};
}
export async function saveAppointments(actor:Actor,id:string,body:any){
 requireRole(actor,'admin');
 if(!Array.isArray(body.appointments)||body.appointments.length>100)throw new BadRequestException('任职记录无效');
 const entries=body.appointments.map((a:any)=>{
   if(!a||typeof a.department!=='string'||typeof a.position!=='string')throw new BadRequestException('请选择部门和职务');
   const term=semesterFields(a);return {department:a.department,position:a.position,semester_year:term.semester_year,semester_season:term.semester_season};
 });
 if(new Set(entries.map((a:any)=>JSON.stringify(a))).size!==entries.length)throw new BadRequestException('同一学期的任职记录不能重复');
 return db.transaction(async tx=>{
   await tx.query('LOCK TABLE semester_structures,accounts,persons,department_terms,person_appointments IN SHARE ROW EXCLUSIVE MODE');
   const person=await resolvePerson(id,tx);await tx.query('SELECT id FROM persons WHERE id=$1 FOR UPDATE',[person.id]);
   const fresh=await one<any>('SELECT version FROM persons WHERE id=$1',[person.id],tx);
   if(body.expected_version!==fresh.version)throw new ConflictException('人员档案已更新，请刷新后重试');
   const before=(await appointmentRows(tx)).filter(a=>a.person_id===person.id);
   for(const entry of entries){
     if(before.some(row=>row.department===entry.department&&row.position===entry.position&&sameTerm(row,entry)))continue;
     const structure=await semesterStructure(entry,tx);
     const position=structure.positions.find(row=>row.name===entry.position);
     const unit=structure.departments.find(row=>row.name===entry.department&&!row.deleted_at);
     if(!unit||!position||!unit.position_ids.includes(position.id))throw new BadRequestException('该学期部门未设置此职务');
   }
   await tx.query('DELETE FROM person_appointments WHERE person_id=$1',[person.id]);
   for(const a of entries){
     await tx.query('INSERT INTO department_terms(name,semester_year,semester_season) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[a.department,a.semester_year,a.semester_season]);
     await tx.query('INSERT INTO person_appointments(person_id,department_term_id,position) SELECT $1,id,$2 FROM department_terms WHERE name=$3 AND semester_year=$4 AND semester_season=$5',[person.id,a.position,a.department,a.semester_year,a.semester_season]);
   }
   const current=entries.filter((a:any)=>sameTerm(a,currentSemester()));
   const account=person.account_id?await one<any>('SELECT id,org_unit,identity,role FROM accounts WHERE id=$1 AND deleted_at IS NULL',[person.account_id],tx):null;
   const state=termIdentity(current,await semesterStructure(currentSemester(),tx));
   if(account&&account.role!=='admin')await tx.query('UPDATE accounts SET identity=$2,role=$3,org_unit=$4 WHERE id=$1',
    [account.id,state.identity,state.role==='admin'?'staff':state.role,state.org_unit]);
   await tx.query('UPDATE persons SET identity=$2,org_unit=$3 WHERE id=$1',[person.id,account?.role==='admin'?'系统管理员':state.identity,state.org_unit]);
   await tx.query('UPDATE persons SET version=version+1 WHERE id=$1',[person.id]);
   await audit(tx,actor,'appointments','person',person.id,before,entries);
   return {version:fresh.version+1};
 });
}
export async function saveProfileTags(actor:Actor,id:string,body:any){
 requireRole(actor,'admin');
 return db.transaction(async tx=>{
   await tx.query('LOCK TABLE semester_structures,accounts,persons,department_terms,person_appointments IN SHARE ROW EXCLUSIVE MODE');
   const nextTags=featureTags(body.tags,(await semesterStructure(currentSemester(),tx)).positions);
   const person=await resolvePerson(id,tx);await tx.query('SELECT id FROM persons WHERE id=$1 FOR UPDATE',[person.id]);
   const fresh=await one<any>('SELECT version FROM persons WHERE id=$1',[person.id],tx);
   if(body.expected_version!==fresh.version)throw new ConflictException('人员档案已更新，请刷新后重试');
   const before=await many('SELECT t.name FROM person_tags p JOIN tags t ON t.id=p.tag_id WHERE p.person_id=$1',[person.id],tx);
   await tx.query('DELETE FROM person_tags WHERE person_id=$1',[person.id]);
   for(const name of nextTags){await tx.query('INSERT INTO tags(id,name) VALUES($1,$2) ON CONFLICT(name) DO NOTHING',[randomUUID(),name]);await tx.query('INSERT INTO person_tags(person_id,tag_id) SELECT $1,id FROM tags WHERE name=$2',[person.id,name]);}
   await tx.query('UPDATE persons SET version=version+1 WHERE id=$1',[person.id]);
   await audit(tx,actor,'tags','person',person.id,before,body.tags);return {version:fresh.version+1};
 });
}

export async function seedAccountAppointment(account:any,tx:SqlClient){
 const id=randomUUID(),term=currentSemester();
 const department=account.org_unit||null;
 const identity=account.identity||'观察员';
 await tx.query('INSERT INTO persons(id,account_id,display_name,org_unit,identity) VALUES($1,$2,$3,$4,$5)',[id,account.id,account.display_name,department||null,identity]);
 for(const name of account.tags??[]){await tx.query('INSERT INTO tags(id,name) VALUES($1,$2) ON CONFLICT(name) DO NOTHING',[randomUUID(),name]);await tx.query('INSERT INTO person_tags(person_id,tag_id) SELECT $1,id FROM tags WHERE name=$2',[id,name]);}
 if(department){
   await tx.query('INSERT INTO department_terms(name,semester_year,semester_season) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[department,term.semester_year,term.semester_season]);
   const position=identity;
   await tx.query('INSERT INTO person_appointments(person_id,department_term_id,position) SELECT $1,id,$2 FROM department_terms WHERE name=$3 AND semester_year=$4 AND semester_season=$5',[id,position,department,term.semester_year,term.semester_season]);
 }
}
