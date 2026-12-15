import {BadRequestException} from '@nestjs/common';
import {db,many,one} from './db';
import {type Actor,audit} from './security';
import {peopleOptions} from './assistance';
import {taskVisible} from './task-features';
import JSZip from 'jszip';
import {projectDetail} from './work';
import {listAssets} from './asset-access';
import {readObject} from './storage';

const csvCell=(value:any)=>'"'+String(value??'').replace(/^[=+@-]/,"'$&").replace(/"/g,'""')+'"';
export async function assignmentCsv(actor:Actor,id:string){
 await projectDetail(actor,id);const rows=await many<any>(`SELECT r.*,t.title,a.display_name FROM assignment_records r JOIN tasks t ON t.id=r.task_id LEFT JOIN accounts a ON a.id=r.actor_id WHERE r.project_id=$1 ORDER BY r.created_at`,[id]);
 const people=await peopleOptions(actor);const output=[['时间','任务','组件','操作人','原负责人','新负责人']];
 for(const row of rows){const t=await one<any>('SELECT * FROM tasks WHERE id=$1',[row.task_id]);if(!await taskVisible(actor,t))continue;const names=(ids:string[])=>ids.map(id=>people.find(p=>p.id===id)?.display_name||id).join('、');output.push([new Date(row.created_at).toISOString(),row.title,row.component_label||row.component_id||'任务',row.display_name,names(row.before_ids),names(row.after_ids)]);}
 await audit(db,actor,'export_assignments','project',id);return '\uFEFF'+output.map(r=>r.map(csvCell).join(',')).join('\r\n');
}
const safeName=(s:string)=>String(s||'未命名').replace(/[\\/:*?"<>|\x00-\x1f]/g,'_').replace(/^[. ]+|[. ]+$/g,'').slice(0,100)||'未命名';
export async function exportProject(actor:Actor,id:string){
 const visibleAssets=new Set((await listAssets(actor)).map((a:any)=>a.id));
 const project=await projectDetail(actor,id);const zip=new JSZip();const top=safeName(project.name);const lines=[`# ${project.name}`,'','## 总体时间线',...project.events.map((e:any)=>`- ${e.canonical_name||'名称待定'}：${e.time_spec.date?.value||'日期待定'} ${e.time_spec.time_of_day?.start||''} → ${e.time_spec.end_date?.value||''} ${e.time_spec.time_of_day?.end||''}`),'','## 文件结构与任务说明'];let bytes=0;
 for(const t of project.tasks){const e=project.events.find((e:any)=>e.id===t.event_id);const folder=`${top}/${safeName(e?.canonical_name||'未分类')}--${e?.id?.slice(0,8)||'direct'}/${safeName(t.title)}--${t.id.slice(0,8)}`;
 const summary=`任务：${t.title}\n截止：${t.deadline_spec.effective_date||t.deadline_spec.date?.value||'未设置'}（${t.deadline_spec.certainty||'未知'}）\n状态：${t.workspace.state||t.workflow_state}\n${t.notes||''}\n${(t.workspace.components||[]).map((c:any)=>`${c.label} [${c.state}]\n${c.text||''}`).join('\n\n')}`;
 zip.file(`${folder}/任务记录.txt`,summary);lines.push(`- ${folder}/`,'  - 任务记录.txt',`  - 说明：${(t.notes||t.title).replace(/\n/g,' ')}`);
 const versions=await many<any>('SELECT a.title,a.id AS asset_id,v.* FROM assets a JOIN asset_task_relations r ON r.asset_id=a.id JOIN asset_versions v ON v.asset_id=a.id WHERE r.task_id=$1 AND a.deleted_at IS NULL ORDER BY v.created_at',[t.id]);
 for(const v of versions){if(!visibleAssets.has(v.asset_id))continue;bytes+=Number(v.size_bytes);if(bytes>300*1024*1024)throw new BadRequestException('项目文件超过 300 MB，请分批下载');const full=safeName(v.original_filename||v.title),ext=full.match(/\.[^.]+$/)?.[0]||'';const filename=`${ext?full.slice(0,-ext.length):full}--v${v.version_no}--${v.id}${ext}`;zip.file(`${folder}/${filename}`,await readObject(v.storage_key));lines.push(`  - ${filename}`);}
 }
 const loose=await many<any>(`SELECT a.id AS asset_id,a.title,v.*,r.event_id FROM assets a JOIN asset_versions v ON v.asset_id=a.id JOIN (SELECT asset_id,NULL::uuid AS event_id FROM asset_project_relations WHERE project_id=$1 UNION SELECT r.asset_id,r.event_id FROM asset_event_relations r JOIN events e ON e.id=r.event_id WHERE e.project_id=$1 AND e.deleted_at IS NULL) r ON r.asset_id=a.id WHERE a.deleted_at IS NULL`,[id]);
 for(const v of loose){if(!visibleAssets.has(v.asset_id))continue;bytes+=Number(v.size_bytes);if(bytes>300*1024*1024)throw new BadRequestException('项目文件超过 300 MB，请分批下载');const event=project.events.find((e:any)=>e.id===v.event_id);const folder=`${top}/${safeName(event?.canonical_name||'项目资料')}/未归入任务`;const full=safeName(v.original_filename||v.title),ext=full.match(/\.[^.]+$/)?.[0]||'';const file=`${folder}/${ext?full.slice(0,-ext.length):full}--v${v.version_no}--${v.id}${ext}`;zip.file(file,await readObject(v.storage_key));lines.push(`- ${file}`);}
 if(project.summary){zip.file(`${top}/项目说明.txt`,project.summary);lines.push(`- ${top}/项目说明.txt`);}
 zip.file('readme.md',lines.join('\n'));await audit(db,actor,'export_zip','project',id);return {name:`${top}.zip`,buffer:await zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'})};
}
