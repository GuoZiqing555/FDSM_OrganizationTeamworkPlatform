'use client';
import Link from '@/lib/tenant-navigation';
import {TaskMark} from './task-mark';
import {TaskCatalog} from './task-catalog-picker';
export {TaskCatalog} from './task-catalog-picker';
import { createContext, useContext, useEffect, useRef } from 'react';
import { X, Plus } from 'lucide-react';
import {SheetHandle} from './phone/controls';
import { projectTaskLabel,taskStates, taskState,taskStatus } from '@/lib/workspace';

export function AddressBar({project,event,task}:{project?:any;event?:any;task?:any}){
 return <nav className="address-bar" aria-label="当前位置"><Link href="/projects">工作台</Link>{project&&<><span>›</span><Link href={`/projects/${project.id}`}>{project.name}</Link></>}{event&&<><span>›</span><Link href={`/events/${event.id}`}>{event.canonical_name||'名称待定'}</Link></>}{task&&<><span>›</span><strong>{task.title}</strong></>}</nav>;
}
const overlayStack:HTMLDivElement[]=[];
const OverlayOpen=createContext(true);
let bodyOverflow="";
export function Overlay({title,close,children,wide=false,header,hideTitle=false,className='',open=true}:{title:string;close:()=>void;children:React.ReactNode;wide?:boolean;header?:React.ReactNode;hideTitle?:boolean;className?:string;open?:boolean}){
 const parentOpen=useContext(OverlayOpen);
 const active=open&&parentOpen;
 const box=useRef<HTMLDivElement>(null);
 const closeRef=useRef(close);closeRef.current=close;
 useEffect(()=>{
 if(!active)return;
 const element=box.current!,prior=document.activeElement as HTMLElement;
 if(!overlayStack.length){bodyOverflow=document.body.style.overflow;document.body.style.overflow='hidden';}
 overlayStack.push(element);element.focus({preventScroll:true});
 const key=(e:KeyboardEvent)=>{
 if(overlayStack[overlayStack.length-1]!==element)return;
 if(e.key==='Escape'){e.preventDefault();e.stopPropagation();closeRef.current();}
 if(e.key==='Tab'){const nodes=element.querySelectorAll<HTMLElement>('button:not(:disabled),a[href],input:not(:disabled),textarea:not(:disabled),select:not(:disabled),[tabindex="0"]');if(!nodes.length)return;const first=nodes[0],last=nodes[nodes.length-1];if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}}
 };
 document.addEventListener('keydown',key);
 return()=>{
  const wasTop=overlayStack.at(-1)===element;
  const index=overlayStack.indexOf(element);
  if(index>=0)overlayStack.splice(index,1);
  if(!overlayStack.length)document.body.style.overflow=bodyOverflow;
  document.removeEventListener('keydown',key);
  if(wasTop){
   const top=overlayStack.at(-1);
   if(prior?.isConnected&&!prior.closest('[inert]')&&(!top||top.contains(prior)))prior.focus({preventScroll:true});
   else top?.focus({preventScroll:true});
  }
 };
 },[active]);
 return <OverlayOpen.Provider value={active}><div className="workspace-overlay" data-dialog={className||undefined} hidden={!active} inert={!active} aria-hidden={active?undefined:true} onClick={e=>{e.stopPropagation();if(active&&e.target===e.currentTarget)close();}}><div ref={box} tabIndex={-1} className={`workspace-dialog ${wide?'wide':''} ${className}`} role="dialog" aria-modal={active?true:undefined} aria-label={title} onClick={e=>e.stopPropagation()}>
  <SheetHandle close={close}/>
  <header className={hideTitle?'overlay-close-only':undefined}>{!hideTitle&&(header||<h2>{title}</h2>)}<button className="icon-button" onClick={close} aria-label="关闭"><X size={21}/></button></header>{children}</div></div></OverlayOpen.Provider>;
}
export function TaskIcon({task,onClick}:{task:any;onClick:()=>void}){const state=taskState(task);return <button className="round-task" data-task-state={state} onClick={onClick} title={`${task.title} · ${taskStatus(state).label}`}><span>{task.title}</span><TaskMark templateKey={task.workspace?.template_key} state={state}/><small>{taskStatus(state).label}</small></button>;}
export function ProjectTask({task,onOpen}:{task:any;onOpen:()=>void}){
 const state=taskState(task);
 const label=taskStatus(state).short;
 return <button type="button" data-motion-key={task.id} className="project-task" data-task-state={state} onClick={onOpen} title={`${task.title} · ${label}`}><strong>{projectTaskLabel(task)}</strong><TaskMark templateKey={task.workspace?.template_key} state={state}/><span>{label}</span></button>;
}
export function ProjectAddTask({onOpen}:{onOpen:()=>void}){
 return <button type="button" className="project-add-task" onClick={onOpen}>
  <strong>编辑任务</strong><i aria-hidden="true"><Plus size={18}/></i>
 </button>;
}
export function TaskLegend(){return <div className="task-legend">{taskStates.map(s=><span key={s.key}><i data-task-state={s.key}/>{s.label}</span>)}</div>;}

export function TimeFields({value,onChange,singleDate=false}:{value:any;onChange:(v:any)=>void;singleDate?:boolean}){
 const set=(key:string,v:any)=>onChange({...value,[key]:{...value[key],...v},timezone:'Asia/Shanghai'});
 return <div className="event-time-fields">
  <div className="event-field-title"><span>日期</span><label className="event-certainty"><input type="checkbox" checked={value.date?.certainty==='tentative'} onChange={e=>set('date',{certainty:e.target.checked?'tentative':value.date?.value?'confirmed':'unknown'})}/>日期暂定</label></div>
  <div className="event-range"><label><span className="event-sr">{singleDate?'日期':'开始日期'}</span><input type="date" value={value.date?.value||''} onChange={e=>set('date',{value:e.target.value||null,certainty:e.target.value?(value.date?.certainty==='tentative'?'tentative':'confirmed'):'unknown'})}/></label>
   {!singleDate&&<><span>至</span><label><span className="event-sr">结束日期</span><input type="date" value={value.end_date?.value||''} min={value.date?.value||undefined} onChange={e=>set('end_date',{value:e.target.value||null})}/></label></>}
  </div>
  <div className="event-field-title"><span>时段</span><label className="event-certainty"><input type="checkbox" checked={value.time_of_day?.certainty==='tentative'} onChange={e=>set('time_of_day',{certainty:e.target.checked?'tentative':value.time_of_day?.start?'confirmed':'unknown'})}/>时间暂定</label></div>
  <div className="event-range"><label><span className="event-sr">开始时间</span><input type="time" value={value.time_of_day?.start||''} onChange={e=>set('time_of_day',{start:e.target.value||null,certainty:e.target.value?(value.time_of_day?.certainty==='tentative'?'tentative':'confirmed'):'unknown'})}/></label><span>至</span>
   <label><span className="event-sr">结束时间</span><input type="time" value={value.time_of_day?.end||''} onChange={e=>set('time_of_day',{end:e.target.value||null})}/></label>
  </div>
 </div>;
}

export function TaskMenu({projectId,eventId,close,saved,category,template=false,open=true}:{projectId:string;eventId?:string;close:()=>void;saved:()=>void;category?:string;template?:boolean;open?:boolean}){
 return <Overlay title="编辑任务" hideTitle close={close} wide className="task-catalog-dialog" open={open}>
  <TaskCatalog projectId={projectId} eventId={eventId} saved={saved} category={category} template={template}/>
 </Overlay>;
}
