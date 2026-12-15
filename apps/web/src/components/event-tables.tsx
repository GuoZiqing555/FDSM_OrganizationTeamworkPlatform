'use client';
import {browserId} from '@/lib/browser-id';

import {useContext,useEffect,useRef,useState} from 'react';
import {PhoneShell} from '@/lib/phone';
import {patch} from '@/lib/api';
import {taskState,taskStates,shortTaskLabel} from '@/lib/workspace';
import {progressTaskValue,taskRecords} from '@/lib/event-overview';
import {AssigneeControl} from './assignee-control';
import {createSerialAutosave} from '@/lib/serial-autosave';
import {nearestDeadline} from '@/lib/deadline-timeline';
import {LinkedTextarea} from './linkified-text';
import {ChevronDown,Menu,SquarePen,X} from 'lucide-react';
import {useSharedWorkspace} from '@/lib/shared-workspace';
import {useLayoutMotion} from '@/lib/motion';

function InlineField({value,save,label,disabled=false,placeholder='点击填写',onClose}:{value:string;save:(value:string)=>Promise<void>;label:string;disabled?:boolean;placeholder?:string;onClose?:()=>void}){
 const [draft,setDraft]=useState(value),[focused,setFocused]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 useEffect(()=>{if(!focused&&!busy)setDraft(value);},[value,focused,busy]);
 const commit=async()=>{
  setFocused(false);
  if(draft===value){onClose?.();return;}
  setBusy(true);setError('');
  try{await save(draft);onClose?.();}catch(e:any){setError(e.message);setDraft(value);}finally{setBusy(false);}
 };
 return <><LinkedTextarea value={draft} disabled={disabled||busy} aria-label={label} placeholder={placeholder}
  onFocus={()=>{setFocused(true);setError('');}} onChange={e=>setDraft(e.target.value)} onBlur={()=>void commit()}
  autoFocus={!!onClose} rows={1} className="event-inline-textarea event-cell-editor"/>
  {error&&<small className="error-box" role="alert">{error}</small>}</>;
}

function DeadlineFields({value,label,disabled,save}:{value?:string;label:string;disabled:boolean;save:(value:string|null)=>Promise<void>}){
 const [month,setMonth]=useState(value?.slice(5,7)||''),[day,setDay]=useState(value?.slice(8,10)||'');
 const [error,setError]=useState('');
 const reset=()=>{setMonth(value?.slice(5,7)||'');setDay(value?.slice(8,10)||'');setError('');};
 useEffect(reset,[value]);
 const commit=async()=>{
  try{
   const next=nearestDeadline(month,day,value);
   setError('');
   if(next!==(value||null))await save(next);
   else reset();
  }catch(problem){setError((problem as Error).message);}
 };
 const field=(name:string,text:string,change:(value:string)=>void)=><input aria-label={label+'截止'+name} inputMode="numeric" maxLength={2}
  placeholder={name} value={text} disabled={disabled} aria-invalid={!!error} onFocus={e=>e.target.select()}
  onChange={e=>{setError('');change(e.target.value.replace(/[^0-9]/g,''));}}
  onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur();if(e.key==='Escape')reset();}}/>;
 return <><span className="deadline-fields" role="group" aria-label={label+' DDL'} title={value||'清空月和日可设为未定'}
  onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))void commit();}}>
  {field('月',month,setMonth)}<span>/</span>{field('日',day,setDay)}
 </span>{error&&<small className="error-box" role="alert">{error}</small>}</>;
}

function OnsiteRow({task,people,defaultDepartments,kind,open,editable,textEditable=editable,assignable=true,save,deleteTask,event}:any){
 const phone=useContext(PhoneShell)&&kind==='progress';
 const ids=[...new Set<string>([task.assignee_account_id,...(task.workspace?.assignee_ids||[])].filter(Boolean))];
 const [assignees,setAssignees]=useState(ids),[busy,setBusy]=useState(false),[error,setError]=useState('');
 useEffect(()=>{if(!busy)setAssignees(ids);},[JSON.stringify(ids),busy]);
 const change=async(value:any)=>{setBusy(true);setError('');try{await save(task,value);}catch(e:any){setError(e.message);throw e;}finally{setBusy(false);}};
 const records=taskRecords(task);
 const deadline=task.deadline_spec?.mode==='absolute'?task.deadline_spec?.date?.value:
  task.deadline_spec?.effective_date||task.deadline_spec?.date?.value;
 const shortDate=typeof deadline==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(deadline)?`${Number(deadline.slice(5,7))}.${Number(deadline.slice(8,10))}`:null;
 const saveDeadline=async(value:string|null)=>{
  if(value===(deadline||null))return;
  const certainty=value?(task.deadline_spec?.mode==='absolute'&&task.deadline_spec?.date?.certainty==='tentative'?'tentative':'confirmed'):'unknown';
  return change({deadline_spec:{mode:'absolute',date:{value,certainty},manual:true,source:'manual'}});
 };
 const value=kind==='progress'?progressTaskValue(task,event):null;
 const [addingNote,setAddingNote]=useState(false);
 const noteLabel=kind==='progress'?task.title+'说明':kind==='people'?'现场人员安排':'物料说明';
 const noteAction=phone&&!records.length&&!addingNote&&textEditable;
 const description=<td className="event-task-description" data-note-action={noteAction||undefined}>
  {records.length?records.map(record=><div key={record.id}>
   {records.length>1&&<small>{record.label}</small>}
   <InlineField label={record.label||'现场安排'} value={record.text} disabled={!textEditable} save={content=>change({content,component_id:record.id})}/>
  </div>):noteAction?
   <button type="button" className="phone-add-note" aria-label={'添加'+noteLabel} onClick={()=>setAddingNote(true)}><SquarePen size={17}/></button>:
   phone&&!textEditable?null:<InlineField label={noteLabel} value="" placeholder={phone?'添加说明':'点击填写'} disabled={!textEditable}
    onClose={phone?()=>setAddingNote(false):undefined} save={content=>change({content,...(kind==='progress'?{use_notes:true}:{})})}/>}
 </td>;
 const owners=<td className="event-task-owners">{assignable?<AssigneeControl people={people} defaultDepartments={defaultDepartments} value={assignees} disabled={!editable||busy} onChange={value=>{setAssignees(value);void change({assignee_ids:value}).catch(()=>setAssignees(ids));}}/>:<span className="muted">—</span>}</td>;
 const state=taskState(task);
 const progress=<td className="event-task-progress">
  <span className="task-state-picker">
   <i aria-hidden="true"/><span aria-hidden="true">{shortTaskLabel(state)}</span>
   {editable&&<ChevronDown size={12} aria-hidden="true"/>}
   <select aria-label={`${task.title}进度`} className="event-state-editor" value={state} disabled={!editable||busy}
    onChange={e=>void change({state:e.target.value}).catch(()=>{})}>
    {taskStates.map(item=><option value={item.key} key={item.key}>{item.label}</option>)}
   </select>
  </span>
  {error&&<small className="error-box" role="alert">{error}</small>}</td>;
 return <tr data-task-state={state}><th scope="row" className="onsite-node-cell"><i className="agenda-node" aria-hidden="true"/><button type="button" className="onsite-task-name" title="打开任务" onClick={()=>open(task.id)}>{task.title}{value!==null&&<span className="onsite-task-value">：{value}</span>}</button></th>
 {kind==='progress'?<>{description}{progress}{owners}<td className="event-task-deadline">
  {editable?<DeadlineFields label={task.title} value={deadline} disabled={busy} save={saveDeadline}/>:shortDate?<time dateTime={deadline} title={deadline}>{shortDate}</time>:<span className="muted">—</span>}
 </td></>:<>
 {description}
 {owners}{progress}
 {editable&&deleteTask&&<td><button type="button" disabled={busy} className="event-row-action danger-action" onClick={()=>void deleteTask(task).catch((e:any)=>setError(e.message))}>删除</button></td>}</>}</tr>;
}
export function OnsiteTable(props:any){
 const progress=props.kind==='progress';
 const columns=progress?['任务','说明','进度','负责人','DDL']:[props.kind==='people'?'现场岗位':'物料',props.kind==='people'?'人员 / 现场安排':'准备说明','负责人','准备状态',...(props.editable&&props.deleteTask?['管理']:[])];
 return <div className="event-table-scroll"><table className={`event-onsite-table event-onsite-compact${progress?' event-progress-table':''}`}><thead><tr>{columns.map(label=><th scope="col" key={label}>{label}</th>)}</tr></thead>
 {props.groups?props.groups.map(({category,tasks}:{category:string;tasks:any[]})=><tbody className="event-task-group" key={category} aria-label={category}>
  <tr className="event-task-group-heading"><th scope="rowgroup" colSpan={columns.length}>{category}<small>{tasks.length} 项</small></th></tr>
  {tasks.map(task=><OnsiteRow {...props} task={task} key={task.id}/>)}
 </tbody>):<tbody>{props.tasks.map((task:any)=><OnsiteRow {...props} task={task} key={task.id}/>)}</tbody>}</table></div>;
}

export function EventAgenda({event,editable,saved}:{event:any;editable:boolean;saved:()=>Promise<void>}){
 const shared=useSharedWorkspace();
 const keyed=(items:any[])=>items.map(row=>({...row,_key:row._key||row.id||browserId()}));
 const [rows,setRows]=useState<any[]>(()=>keyed(event.agenda||[])),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const agendaMotion=useLayoutMotion<HTMLElement>('tr[data-agenda-key]','y',rows);
 const current=useRef(rows),baseline=useRef(rows),dirty=useRef(false),version=useRef(event.version),composing=useRef(false),mounted=useRef(true);
 const saveTimer=useRef<ReturnType<typeof setTimeout>|null>(null),inFlight=useRef(false),callbacks=useRef({saved,editable});
 callbacks.current={saved,editable};
 const saver=useRef<ReturnType<typeof createSerialAutosave<any[]>>|null>(null);
 const clearTimer=()=>{if(saveTimer.current){clearTimeout(saveTimer.current);saveTimer.current=null;}};
 if(!saver.current)saver.current=createSerialAutosave({
  read:()=>current.current,
  dirty:()=>dirty.current,
  valid:items=>{
   if(!callbacks.current.editable||composing.current)return false;
   if(items.some(row=>!row.title.trim())){if(mounted.current)setError('请填写环节名称');return false;}
   return true;
  },
  persist:async snapshot=>{
   inFlight.current=true;if(mounted.current){setBusy(true);setError('');}
   try{
    const items=snapshot.map(({_key,...row})=>row);
    const result=shared?await shared.saveAgenda(event.id,version.current,items):await patch(`events/${event.id}/agenda`,{expected_version:version.current,items});
    version.current=result.version;
    const persisted=result.items.map((row:any,index:number)=>({...row,_key:snapshot[index]._key}));
    baseline.current=persisted;
    if(current.current===snapshot){current.current=persisted;dirty.current=false;}
    else{
     // Preserve typing, order and deletions made during the request; only reconcile new IDs.
     const ids=new Map(persisted.map((row:any)=>[row._key,row.id]));
     current.current=current.current.map(row=>ids.has(row._key)?{...row,id:ids.get(row._key)}:row);
    }
    if(mounted.current)setRows(current.current);
    // A refresh failure must not turn a successful write into a duplicate retry.
    if(!dirty.current)void callbacks.current.saved().catch(()=>{});
   }finally{inFlight.current=false;if(mounted.current)setBusy(false);}
  }
 });
 const save=async()=>{clearTimer();try{await saver.current!();}catch(e:any){if(mounted.current)setError(`${e.message||'暂时无法保存'}；输入已保留，请重试。`);}};
 const queueSave=()=>{clearTimer();if(!composing.current)saveTimer.current=setTimeout(()=>void save(),650);};
 const mutate=(next:any[],immediate=false)=>{current.current=next;dirty.current=true;setRows(next);setError('');if(immediate)void save();else queueSave();};
 const change=(key:string,field:string,value:string)=>mutate(current.current.map(row=>row._key===key?{...row,[field]:value}:row));
 const [dragging,setDragging]=useState<string|null>(null),[dropTarget,setDropTarget]=useState<string|null>(null);
 const drag=useRef<{key:string;target:string;pointer:number;active:boolean;timer:ReturnType<typeof setTimeout>}|null>(null);
 const move=(key:string,target:string,animate=false)=>{
  const items=current.current,from=items.findIndex(r=>r._key===key),to=items.findIndex(r=>r._key===target);
  if(!callbacks.current.editable||from<0||to<0||from===to)return;
  const next=[...items],item=next.splice(from,1)[0];next.splice(to,0,item);
  if(animate)agendaMotion.capture();
  mutate(next,true);
 };
 const finishDrag=(commit=false,pointer?:number)=>{const value=drag.current;if(value){if(pointer!==undefined&&pointer!==value.pointer)return;clearTimeout(value.timer);if(commit&&value.active)move(value.key,value.target,true);}drag.current=null;setDragging(null);setDropTarget(null);};
 useEffect(()=>()=>{if(drag.current)clearTimeout(drag.current.timer);},[]);
 function startDrag(e:React.PointerEvent<HTMLButtonElement>,key:string){
  if(e.button!==0||!editable||drag.current)return;e.preventDefault();e.currentTarget.setPointerCapture?.(e.pointerId);
  const value={key,target:key,pointer:e.pointerId,active:false,timer:setTimeout(()=>{value.active=true;setDragging(key);setDropTarget(key);},180)};drag.current=value;
 }
 function trackDrag(e:React.PointerEvent<HTMLButtonElement>){
  const value=drag.current;if(!value?.active||value.pointer!==e.pointerId)return;e.preventDefault();
  const table=e.currentTarget.closest('table'),target=document.elementFromPoint(e.clientX,e.clientY)?.closest<HTMLTableRowElement>('tr[data-agenda-key]');
  if(target&&table?.contains(target)&&value.target!==target.dataset.agendaKey){value.target=target.dataset.agendaKey!;setDropTarget(value.target);}
 }
 useEffect(()=>{if(!dirty.current&&!inFlight.current&&event.version>=version.current){const next=keyed((event.agenda||[]).map((row:any)=>({...row,_key:current.current.find(r=>r.id===row.id)?._key})));current.current=next;baseline.current=next;version.current=event.version;setRows(next);}},[event]);
 useEffect(()=>{
  mounted.current=true;
  const leave=(e:BeforeUnloadEvent)=>{if(dirty.current){void save();e.preventDefault();e.returnValue='';}};
  window.addEventListener('beforeunload',leave);
  return()=>{mounted.current=false;clearTimer();window.removeEventListener('beforeunload',leave);if(dirty.current)void save();};
 },[]);
 return <section ref={agendaMotion.ref} className="event-section" onCompositionStart={()=>{composing.current=true;clearTimer();}} onCompositionEnd={()=>{composing.current=false;queueSave();}} onBlur={e=>{if(dirty.current&&!composing.current&&!e.currentTarget.contains(e.relatedTarget as Node))void save();}}><div className="event-section-heading"><h2>活动流程</h2>{editable&&<div className="button-group"><button type="button" className="event-subtle-action" onClick={()=>mutate([...current.current,{_key:browserId(),title:'新环节',start_time_of_day:'',notes:''}],true)}>＋ 添加环节</button>{error&&dirty.current&&<><button type="button" disabled={busy} className="event-subtle-action" onClick={()=>void save()}>重试</button><button type="button" className="event-subtle-action" disabled={busy} onClick={()=>{clearTimer();current.current=baseline.current;dirty.current=false;setRows(baseline.current);setError('');void callbacks.current.saved().catch(()=>{});}}>放弃未保存修改</button></>}</div>}</div>
 {error&&<p className="error-box" role="alert">{error}</p>}{rows.length?<div className="event-table-scroll"><table className="event-onsite-table event-agenda-table"><thead><tr><th>时间</th><th>环节</th><th>说明</th>{editable&&<th><span className="sr-only">管理</span></th>}</tr></thead><tbody>{rows.map((row,index)=><tr key={row._key} data-agenda-key={row._key} className={`${dragging===row._key?'agenda-dragging':''} ${dropTarget===row._key&&dragging!==row._key?'agenda-drop-target':''}`}><td className="agenda-time"><span className="agenda-node" aria-hidden="true"/><input type="time" aria-label="环节时间" className="event-cell-editor" disabled={!editable} value={row.start_time_of_day||''} onChange={e=>change(row._key,'start_time_of_day',e.target.value)}/></td><td><input aria-label="环节名称" className="event-cell-editor" disabled={!editable} value={row.title} onChange={e=>change(row._key,'title',e.target.value)}/></td><td><textarea rows={1} aria-label="环节说明" className="event-cell-editor" disabled={!editable} value={row.notes||''} onChange={e=>change(row._key,'notes',e.target.value)}/></td>{editable&&<td><div className="agenda-row-actions"><button type="button" className="agenda-drag-handle" aria-label={`拖动环节：${row.title}`} title="长按拖动排序；也可用上下方向键移动" onPointerDown={e=>startDrag(e,row._key)} onPointerMove={trackDrag} onPointerUp={e=>finishDrag(true,e.pointerId)} onPointerCancel={e=>finishDrag(false,e.pointerId)} onLostPointerCapture={e=>finishDrag(false,e.pointerId)} onKeyDown={e=>{if(e.key==='Escape')finishDrag();if(e.key==='ArrowUp'||e.key==='ArrowDown'){e.preventDefault();const target=rows[index+(e.key==='ArrowUp'?-1:1)];if(target)move(row._key,target._key);}}}><Menu size={15}/></button><button type="button" aria-label={`删除环节：${row.title}`} title="删除环节" className="agenda-remove" onClick={()=>mutate(current.current.filter(r=>r._key!==row._key),true)}><X size={15}/></button></div></td>}</tr>)}</tbody></table></div>:<p className="event-list-empty">尚未填写活动流程。</p>}</section>;
}
