'use client';
import {useEffect,useState} from 'react';
import {createPortal} from 'react-dom';
import {useWorkspaceRequests} from '@/lib/workspace-requests';
import {useFeatures} from '@/lib/features';
import {activityTitle} from '@/lib/use-workspace-activities';
import {AssigneePanel} from './assignee-picker';
import {Overlay} from './workspace-ui';
import {taskState,taskStates} from '@/lib/workspace';
export function SheetRelationPicker({kind,taskId,close,select,initialIds=[]}:{kind:'person'|'task';taskId?:string;close:()=>void;select:(row:any)=>void;initialIds?:string[]}){
 const {api}=useWorkspaceRequests();
 const {ready,flags}=useFeatures(),flat=flags.workspace_mode==='two_level';
 const [rows,setRows]=useState<any[]>([]),[departments,setDepartments]=useState<string[]>([]),[loading,setLoading]=useState(true),[error,setError]=useState(''),[chosen,setChosen]=useState<string[]>(initialIds);
 const [search,setSearch]=useState(''),[project,setProject]=useState(''),[event,setEvent]=useState(''),[state,setState]=useState('');
 useEffect(()=>{let active=true;Promise.all([api<any[]>(kind==='person'?'directory':'tasks'),taskId?api<any>('tasks/'+taskId):Promise.resolve(null)]).then(([items,task])=>{if(!active)return;setRows(items);if(task?.assignee_departments)setDepartments(task.assignee_departments);}).catch(e=>{if(active)setError(e.message);}).finally(()=>{if(active)setLoading(false);});return()=>{active=false;};},[kind,taskId,api]);
 const visible=rows.filter(row=>(!ready||(flat?!event||row.event_id===event:!project||row.project_id===project))&&(!state||taskState(row)===state)&&[row.title,row.project_name,row.event_name].some(v=>String(v||'').toLowerCase().includes(search.toLowerCase())));
 const done=()=>{if(kind==='person'){const items=chosen.map(id=>rows.find(r=>r.id===id)).filter(Boolean).map(p=>({id:p.id,label:p.display_name}));select({id:chosen[0]||'',ids:chosen,items,display_name:items.map(p=>p.label).join(' ')});}else{const row=rows.find(row=>row.id===chosen[0]);if(row)select(row);}};
 return createPortal(<Overlay title={kind==='person'?'负责人':'关联任务'} close={close} className="assignee-side-dialog sheet-relation-dialog">{error?<p className="error-box">{error}</p>:loading?<p>正在加载…</p>:kind==='person'?<AssigneePanel people={rows} value={chosen} onChange={setChosen} defaultDepartments={departments} onDone={done}/>:<div className="task-assignee-panel">
 <input aria-label="搜索关联任务" placeholder="搜索任务、活动或项目" value={search} onChange={e=>setSearch(e.target.value)}/>
 <div className="assignee-filter-area sheet-task-filters">{ready&&!flat&&<label>所属项目<select value={project} onChange={e=>{setProject(e.target.value);setEvent('');}}><option value="">全部项目</option>{[...new Map(rows.filter(r=>r.project_id).map(r=>[r.project_id,r.project_name])).entries()].map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>}{ready&&flat&&<label>所属活动<select value={event} onChange={e=>setEvent(e.target.value)}><option value="">全部活动</option>{[...new Map(rows.filter(r=>r.event_id).map(r=>[r.event_id,activityTitle(r.project_name,r.event_name)])).entries()].map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>}<div className="filter-tags" aria-label="任务状态筛选"><span>状态</span><button type="button" aria-pressed={!state} onClick={()=>setState('')}>全部</button>{taskStates.map(s=><button type="button" key={s.key} aria-pressed={state===s.key} onClick={()=>setState(s.key)}>{s.label}</button>)}</div></div>
 <div className="assignee-list-caption"><span>{visible.length} 项符合筛选 · 已选 {chosen.length} 项</span><button type="button" onClick={()=>{setSearch('');setProject('');setEvent('');setState('');}}>显示全部任务</button></div>
 <div className="picker-options" aria-label="可关联任务">{visible.map(row=><label className="check-inline" key={row.id}><input type="radio" name="sheet-task-relation" checked={chosen[0]===row.id} onChange={()=>setChosen([row.id])}/><span className="assignee-person"><strong>{row.title}</strong><small>{[row.project_name,row.event_name].filter(Boolean).join(' › ')}</small></span></label>)}{!visible.length&&<p className="muted">暂无符合条件的任务，可以调整上方筛选。</p>}</div><button type="button" className="btn btn-primary" disabled={!chosen.length} onClick={done}>完成</button></div>}</Overlay>,document.body);
}
