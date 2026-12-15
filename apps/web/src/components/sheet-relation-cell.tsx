'use client';
import {tenantPath} from '@/lib/tenant-path';
import {taskStatus} from '@/lib/workspace';

import {Relation} from '@/lib/sheet-model';
import {downloadFile} from './selection';
import {useSharedWorkspace} from '@/lib/shared-workspace';
export function SheetRelationCell({relation:r,canEditField,openTask,openDocument,edit,error}:{relation:Relation;canEditField:boolean;openTask:(id:string)=>void;openDocument:(id:string)=>void;edit:()=>void;error:(message:string)=>void}){
 const shared=useSharedWorkspace();
 if(r.unavailable)return <span className="muted">{r.label}</span>;
 const people=['person','people','task_assignees'].includes(r.kind),items=r.items||((r.kind==='person')?[{id:r.id,label:r.label}]:[]),smart=['task_state','task_deadline','task_assignees'].includes(r.kind);
 const activate=()=>r.kind==='task'?openTask(r.id):r.kind==='document'?openDocument(r.id):r.kind==='asset'?void (shared?.full?shared.downloadAsset(r.id,undefined,r.label):downloadFile('assets/'+r.id+'/download',r.label)).catch(e=>error(e.message)):smart&&canEditField?edit():undefined;
 return <span className={'sheet-relation sheet-relation-'+r.kind} onPointerDown={e=>e.stopPropagation()} onDoubleClick={e=>e.stopPropagation()}>{people?<>{items.map((p,i)=><a key={p.id+'-'+i} href={tenantPath('/directory/'+p.id)} target="_blank" rel="noopener noreferrer">{p.label}</a>)}{!items.length&&<span>{r.label||'未关联'}</span>}{canEditField&&<button type="button" title="修改负责人" onClick={edit}>编辑</button>}</>:r.kind==='task_notes'?<span>{r.label}</span>:<button type="button" className="sheet-binding-value" title={smart?canEditField?'点击编辑任务字段':r.label:'打开'+r.label} onClick={activate}>{r.kind==='task_state'&&<i className="sheet-status-dot" data-task-state={taskStatus(r.value).key}/>}<span>{r.label||'未定'}</span>{['task','document','asset'].includes(r.kind)&&<small>↗</small>}</button>}</span>;
}
