import { many } from './db';
import { Actor } from './security';
import { projectDetail } from './work';
import { deadlineFor } from './assistance';
import { effectiveDeadline } from './task-features';
import { mediaList } from './media';
import {assignedTo} from './personal-tasks';
import {listAssets} from './asset-access';

export async function projectTimeline(actor:Actor,id:string){
  const project=await projectDetail(actor,id);
  const accounts=await many<any>('SELECT id,display_name FROM accounts WHERE deleted_at IS NULL');
  const items:any[]=project.events.map((e:any)=>({type:'event',id:e.id,project_id:id,project_name:project.name,label:e.canonical_name||'名称待定',date:e.time_spec?.date?.value||null,end_date:e.time_spec?.end_date?.value,start_time:e.time_spec?.time_of_day?.start,end_time:e.time_spec?.time_of_day?.end,certainty:e.time_spec?.date?.certainty,assignee_ids:[]}));
  for(const task of project.tasks){
    const event=project.events.find((e:any)=>e.id===task.event_id) as any;
    const spec=await deadlineFor(effectiveDeadline(task.deadline_spec,event?.time_spec?.date?.value),event);
    const ids=[...new Set<string>([task.assignee_account_id,...(task.workspace?.assignee_ids||[]),...(task.workspace?.components||[]).flatMap((c:any)=>c.assignee_ids||[])].filter(Boolean))];
    items.push({type:'task',id:task.id,project_id:id,event_id:task.event_id,is_mine:assignedTo(task,actor.id),label:task.title,date:spec?.effective_date||spec?.date?.value||null,certainty:spec?.certainty||spec?.date?.certainty,workflow_state:task.workspace?.state||task.workflow_state,assignee_ids:ids});
  }
  return {project,dated:items.filter(i=>i.date).sort((a,b)=>a.date.localeCompare(b.date)),pending:items.filter(i=>!i.date),people:accounts.filter(a=>items.some(i=>i.assignee_ids.includes(a.id)))};
}

export async function projectSummary(actor:Actor,id:string){
  const project=await projectDetail(actor,id);
  const allowedFiles=new Set((await listAssets(actor)).map(a=>a.id));
  const publications=project.tasks.filter((t:any)=>['post','news'].includes(t.workspace?.template_key)||/推送|通讯稿/.test(t.title));
  const files=await many<any>(`SELECT r.task_id,a.id AS asset_id,COALESCE(v.original_filename,a.title) AS title,v.id AS version_id,v.created_at
    FROM asset_task_relations r JOIN tasks t ON t.id=r.task_id JOIN assets a ON a.id=r.asset_id JOIN asset_versions v ON v.id=a.current_version_id
    WHERE t.project_id=$1 AND a.deleted_at IS NULL ORDER BY v.created_at DESC`,[id]);
  for(let i=files.length-1;i>=0;i--)if(!allowedFiles.has(files[i].asset_id))files.splice(i,1);
  return {project,photos:(await mediaList(actor,{project:id})).filter((m:any)=>m.mime.startsWith('image/')),
    publications:publications.map((t:any)=>({id:t.id,title:t.title,event_id:t.event_id,project_id:id,kind:t.workspace?.template_key==='post'||/推送/.test(t.title)?'post':'news',texts:(t.workspace?.components||[]).filter((c:any)=>c.type==='text'&&c.text?.trim()).map((c:any)=>({label:c.label,text:c.text})),files:files.filter(f=>f.task_id===t.id)}))};
}
