import {BadRequestException,ConflictException,NotFoundException} from '@nestjs/common';
import {z} from 'zod';
import {db,many,one} from './db';
import {featureSettings} from './feature-settings';
import {Actor,audit,emit,requireRole} from './security';

const localProject='deleted_at IS NULL AND system_key IS NULL';
const pending=`FROM events e JOIN projects p ON p.id=e.project_id
 WHERE e.project_assignment_pending AND e.deleted_at IS NULL AND p.deleted_at IS NULL
 AND p.system_key IS NULL`;
const assignment=z.object({
 project_id:z.string().uuid(),
 events:z.array(z.object({id:z.string().uuid(),version:z.number().int().positive()})).min(1),
}).strict();

export async function pendingProjectActivities(summary:boolean){
 const {workspace_mode}=featureSettings();
 if(workspace_mode!=='three_level')return {available:false,total:0,items:[],projects:[]};
 if(summary){
  const row=await one<{total:number}>(`SELECT count(*)::int AS total ${pending}`);
  return {available:true,total:row?.total??0};
 }
 const [items,projects]=await Promise.all([
  many(`SELECT e.id,e.version,e.project_id,e.canonical_name,e.time_spec->'date'->>'value' AS activity_date,
   p.name AS project_name,p.semester_year,p.semester_season,p.owner_org_unit ${pending}
   ORDER BY p.semester_year DESC,p.semester_season ASC,activity_date NULLS LAST,p.name,e.sort_order,e.id`),
  many(`SELECT id,name,semester_year,semester_season,owner_org_unit FROM projects WHERE ${localProject}
   ORDER BY activity_container,semester_year DESC,semester_season ASC,name,id`),
 ]);
 return {available:true,total:items.length,items,projects};
}

export async function assignPendingActivities(actor:Actor,body:unknown){
 requireRole(actor,'admin','manager','teacher','staff');
 const parsed=assignment.safeParse(body);
 if(!parsed.success)throw new BadRequestException('请选择要整理的活动与目标项目');
 const {project_id,events}=parsed.data;
 const ids=events.map(event=>event.id);
 if(new Set(ids).size!==ids.length)throw new BadRequestException('活动不能重复选择');
 return db.transaction(async tx=>{
  if(featureSettings().workspace_mode!=='three_level')throw new ConflictException('当前为二级模式，请在三级模式下整理活动');
  const sources=await many<{project_id:string}>('SELECT DISTINCT project_id FROM events WHERE id=ANY($1::uuid[])',[ids],tx);
  const projectIds=[...new Set([project_id,...sources.map(source=>source.project_id)])];
  const projects=await many<{id:string;name:string}>(`SELECT id,name FROM projects WHERE id=ANY($1::uuid[]) AND ${localProject} ORDER BY id FOR UPDATE`,[projectIds],tx);
  const destination=projects.find(project=>project.id===project_id);
  if(!destination)throw new NotFoundException('目标项目已移除，请重新选择');
  const rows=await many<{id:string;project_id:string;version:number}>(`
   SELECT id,project_id,version FROM events WHERE id=ANY($1::uuid[]) AND deleted_at IS NULL AND project_assignment_pending
   ORDER BY id FOR UPDATE`,[ids],tx);
  const byId=new Map(rows.map(row=>[row.id,row]));
  const allowedProjects=new Set(projects.map(project=>project.id));
  if(events.some(event=>{
   const row=byId.get(event.id);
   return !row||event.version!==row.version||!allowedProjects.has(row.project_id);
  }))throw new ConflictException('有活动已更新、归入项目或移除，请刷新后重新选择');
  const limit=await one<{position:number}>(`SELECT COALESCE(MAX(sort_order),0) AS position FROM events WHERE project_id=$1`,[project_id],tx);
  let position=Number(limit?.position??0);
  for(const id of ids){
   const previous=byId.get(id)!;
   await tx.query(`UPDATE events SET project_id=$2,sort_order=$3,project_assignment_pending=false,
    previous_workspace_project_id=CASE WHEN project_id<>$2 THEN project_id ELSE previous_workspace_project_id END,
    organization_template_source_id=COALESCE(organization_template_source_id,(SELECT organization_template_id FROM projects WHERE id=events.project_id)),
    version=version+1,updated_at=now() WHERE id=$1`,[id,project_id,++position]);
   await audit(tx,actor,'assign_to_project','event',id,{project_id:previous.project_id},{project_id});
   await emit(tx,'EventChanged',{id});
  }
  const moved=await many<{id:string}>(`UPDATE tasks SET project_id=$2,version=version+1,updated_at=now()
   WHERE event_id=ANY($1::uuid[]) AND project_id<>$2 RETURNING id`,[ids,project_id],tx);
  if(moved.length){
   const taskIds=moved.map(task=>task.id);
   await tx.query('UPDATE assignment_records SET project_id=$2 WHERE task_id=ANY($1::uuid[])',[taskIds,project_id]);
   for(const id of taskIds)await emit(tx,'TaskChanged',{id});
  }
  await tx.query('UPDATE projects SET version=version+1,updated_at=now() WHERE id=ANY($1::uuid[])',[projectIds]);
  return {project_id,project_name:destination.name,event_ids:ids};
 });
}
