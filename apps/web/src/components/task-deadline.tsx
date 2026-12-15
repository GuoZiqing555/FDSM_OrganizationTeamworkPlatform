'use client';
import {useState,type ReactNode} from 'react';
import {CalendarDays,CalendarClock,ChevronDown,ChevronLeft,ChevronRight,Clock3,CalendarCheck,CalendarOff} from 'lucide-react';
import {dayMs,isoDay,parseDay,shanghaiToday} from '@/lib/deadline-timeline';
import {Region} from './region';

function DeadlineCalendar({value,pick,children}:{value:string;pick:(value:string)=>void;children:ReactNode}){
 const today=shanghaiToday();
 const [month,setMonth]=useState(()=>(value||today).slice(0,7));
 const first=parseDay(month+'-01'),start=new Date(first);
 const offset=(start.getUTCDay()+6)%7;
 const move=(n:number)=>Date.UTC(start.getUTCFullYear(),start.getUTCMonth()+n,1);
 const days=(move(1)-first)/dayMs;
 return <div className="deadline-calendar">
  <div className="deadline-month">
   <button type="button" aria-label="上个月" onClick={()=>setMonth(isoDay(move(-1)).slice(0,7))}><ChevronLeft size={17}/></button>
   <strong aria-live="polite">{month.slice(0,4)} 年 {Number(month.slice(5))} 月</strong>
   <button type="button" aria-label="下个月" onClick={()=>setMonth(isoDay(move(1)).slice(0,7))}><ChevronRight size={17}/></button>
  </div>
  <div className="deadline-days">
   {Array.from('一二三四五六日',day=><span key={day}>{day}</span>)}
   {Array.from({length:days},(_,i)=>{
    const date=isoDay(first+i*dayMs);
    return <button key={date} type="button" aria-label={date} aria-current={date===today?'date':undefined} aria-pressed={value===date}
     style={i===0?{gridColumnStart:offset+1}:undefined} onClick={()=>pick(date)}>{i+1}</button>;
   })}
  </div>
  <div className="deadline-footer">{children}<button type="button" className="deadline-today" onClick={()=>{setMonth(today.slice(0,7));pick(today);}}>今天</button></div>
 </div>;
}

export function TaskDeadline({value,onChange,editable,structureOnly=false}:{value:any;onChange:(value:any)=>void;editable:boolean;structureOnly?:boolean}){
 const [open,setOpen]=useState(false);
 const spec=value||{mode:'event'},offset=spec.offset_days??0;
 const day=spec.mode==='absolute'?spec.date?.value:spec.effective_date;
 const tentative=(spec.date?.certainty||spec.certainty)==='tentative';
 const relative=offset===0?'活动当天':(offset<0?'活动前 ':'活动后 ')+Math.abs(offset)+' 天';
 const rule=spec.mode==='absolute'?(day?'absolute':'unknown'):spec.mode||'event';
 const [calendar,setCalendar]=useState(false);
 const [after,setAfter]=useState(offset>0);
 const positive=offset>0||offset===0&&after;
 const selected=calendar?'absolute':rule;
 const label=rule==='relative'?relative:rule==='previous_workday'?'活动前最后工作日':rule==='event'?'跟随活动':'未定';
 const absolute=(date:string|null,flag=tentative)=>onChange({mode:'absolute',date:{value:date,certainty:date?flag?'tentative':'confirmed':'unknown'}});
 function option(mode:string,text:string,Icon:typeof CalendarDays){
  return <button type="button" aria-pressed={selected===mode} onClick={()=>{
   setCalendar(mode==='absolute');
   if(mode==='relative')setAfter(false);
   if(mode==='absolute'||mode===rule)return;
   if(mode==='unknown')absolute(null);
   else onChange(mode==='relative'?{mode,offset_days:-7}:{mode});
  }}><Icon size={16}/>{text}</button>;
 }
 return <section className="task-deadline">
  <button type="button" className="deadline-trigger" disabled={!editable} aria-expanded={open} onClick={()=>{setOpen(!open);setCalendar(false);}}>
   <CalendarClock size={16}/><span>截止日期</span><strong>{!structureOnly&&day?day.replaceAll('-',' / ')+(tentative?' · 暂定':''):label}</strong>
   {editable&&<ChevronDown size={16}/>}
  </button>
  {open&&<div className="deadline-settings" data-motion-detail="down">
   <div className="deadline-rules" role="group" aria-label="截止规则"><Region name="task.deadline.rules" items={{
    event:option('event','跟随活动',CalendarClock),
    absolute:!structureOnly&&option('absolute','指定日期',CalendarDays),
    relative:option('relative','相对日期',Clock3),
    previous_workday:option('previous_workday','活动前最后工作日',CalendarCheck),
    unknown:!structureOnly&&option('unknown','未定',CalendarOff),
   }}/></div>
   {selected==='relative'&&<div className="deadline-offset">
    <button type="button" aria-pressed={!positive} onClick={()=>{setAfter(false);onChange({mode:'relative',offset_days:-Math.abs(offset)});}}>活动前</button>
    <button type="button" aria-pressed={positive} onClick={()=>{setAfter(true);onChange({mode:'relative',offset_days:Math.abs(offset)});}}>活动后</button>
    <input type="number" aria-label="相隔天数" min="0" max="3650" value={Math.abs(offset)} onFocus={e=>e.target.select()}
     onChange={e=>{setAfter(positive);onChange({mode:'relative',offset_days:(positive?1:-1)*Math.min(3650,Math.abs(Math.trunc(Number(e.target.value))))});}}/> 天
   </div>}
   {!structureOnly&&selected==='absolute'&&<DeadlineCalendar value={day||''} pick={date=>absolute(date)}>
    <label className="check-inline"><input type="checkbox" disabled={!spec.date?.value} checked={!!spec.date?.value&&tentative} onChange={e=>absolute(day,e.target.checked)}/>日期暂定</label></DeadlineCalendar>}
  </div>}
 </section>;
}
