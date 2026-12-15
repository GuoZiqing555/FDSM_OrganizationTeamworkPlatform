'use client';
import Link from '@/lib/tenant-navigation';
import {Region} from './region';
import {useMemo,useState} from 'react';
import {ChevronLeft,ChevronRight} from 'lucide-react';
import {taskHref,taskStatus} from '@/lib/workspace';
import {calendarWeek,prepareCalendar} from '@/lib/calendar-layout';
import {useRetainedSurface,useStepMotion} from '@/lib/motion';
import {Overlay} from './workspace-ui';
const day=86400000;
const href=(i:any)=>i.type==='task'?taskHref(i):`/events/${i.id}`;
const itemName=(i:any)=>i.type==='event'&&i.project_name?`${i.project_name} · ${i.label}`:i.label;
export function MonthCalendar({calendar,hrefFor=href}:{calendar:any;hrefFor?:(item:any)=>string}){
 const now=new Date(),[cursor,setCursor]=useState(new Date(now.getFullYear(),now.getMonth(),1)),[expanded,setExpanded]=useState<{date:string;items:any[]}|null>(null);
 const monthRef=useStepMotion<HTMLDivElement>(cursor.getFullYear()*12+cursor.getMonth());
 const visible=useRetainedSurface(expanded,true,'--motion-dialog-exit');
 const first=Date.UTC(cursor.getFullYear(),cursor.getMonth(),1),offset=(new Date(first).getUTCDay()+6)%7,start=first-offset*day;
 const weeks=Math.ceil((offset+new Date(cursor.getFullYear(),cursor.getMonth()+1,0).getDate())/7);
 const prepared=useMemo(()=>prepareCalendar(calendar.dated||[]),[calendar.dated]);
 const rows=useMemo(()=>Array.from({length:weeks},(_,w)=>calendarWeek(prepared,start+w*7*day)),[prepared,start,weeks]);
 const today=`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;
 return <section className="panel home-calendar" data-motion-entry="collection"><div className="calendar-toolbar"><h2 aria-live="polite" aria-atomic="true">{cursor.getFullYear()} 年 {cursor.getMonth()+1} 月</h2><div className="calendar-nav"><Region name="calendar.actions" items={{
   previous:<button aria-label="上个月" className="icon-button" onClick={()=>setCursor(new Date(cursor.getFullYear(),cursor.getMonth()-1,1))}><ChevronLeft size={18}/></button>,
   today:<button className="btn btn-quiet" onClick={()=>setCursor(new Date(now.getFullYear(),now.getMonth(),1))}>今天</button>,
   next:<button aria-label="下个月" className="icon-button" onClick={()=>setCursor(new Date(cursor.getFullYear(),cursor.getMonth()+1,1))}><ChevronRight size={18}/></button>,
  }}/></div></div>
 <div className="calendar-weekdays">{['一','二','三','四','五','六','日'].map(d=><span key={d}>周{d}</span>)}</div>
 <div ref={monthRef} className="calendar-dates">{rows.map(({bars,days},w)=>{const ws=start+w*7*day;return <div className="calendar-week calendar-week-limited" key={w}>
  <div className="calendar-day-cells">{days.map((items,d)=>{
   const date=new Date(ws+d*day),key=date.toISOString().slice(0,10);
   const showDay=()=>setExpanded({date:key,items});
   return <div className={`${date.getUTCMonth()!==cursor.getMonth()?'is-empty':''} ${key===today?'is-today':''}`} key={d}>
    <span className={items.length ? "day-number has-items" : "day-number"}>{date.getUTCDate()}</span>
    {items.length>0&&<button type="button" className="calendar-day-button" onClick={showDay}
      aria-label={`${key} · 查看全部 ${items.length} 项`} aria-haspopup="dialog">
     <span className="day-number">{date.getUTCDate()}</span>
     <span className="calendar-day-marks" aria-hidden="true">
      {items.slice(0,3).map(item=><span key={`${item.type}-${item.id}`}>
       <i className="calendar-ddl-dot" data-task-state={item.type==='task'?taskStatus(item.workflow_state).key:undefined}/>
       <span className="calendar-day-name">{item.label}</span>
      </span>)}
      {items.length>3&&<b>+</b>}
     </span>
    </button>}
    {items.length>3&&<button className="calendar-more" onClick={showDay}>更多任务 <span>+{items.length-3}</span></button>}
   </div>;
  })}</div>
  {bars.map(i=><Link key={`${i.type}-${i.id}-${i.a}`} href={hrefFor(i)} className={i.type==='task'?'calendar-ddl':'calendar-event'} data-task-state={i.type==='task'?taskStatus(i.workflow_state).key:undefined} title={`${itemName(i)} · ${i.date}${i.certainty==='tentative'?'（暂定）':''}`} style={{left:`${i.left}%`,width:`max(3px, ${i.width}%)`,top:26+i.lane*22}}>{i.type==='task'&&<span className="calendar-ddl-dot" aria-hidden="true"/>}<span className="calendar-entry-name">{itemName(i)}</span>{i.type==='event'&&<span className="calendar-event-block" aria-hidden="true"/>}</Link>)}
 </div>;})}</div>
 {calendar.loading&&<div className="pending-strip is-loading" aria-hidden="true"/>}
 {calendar.pending?.length>0&&<details className="pending-strip"><summary>日期待定 · {calendar.pending.length} 项</summary>{calendar.pending.map((i:any)=><p key={`${i.type}-${i.id}`}><Link href={hrefFor(i)}>{itemName(i)}</Link></p>)}</details>}
 {visible&&<Overlay open={!!expanded} title={`${visible.date} · 全部事项`} close={()=>setExpanded(null)}><div className="calendar-more-list">{visible.items.map(i=><Link href={hrefFor(i)} key={`${i.type}-${i.id}`} onClick={()=>setExpanded(null)}><small>{i.type==='event'?'活动':i.is_mine?'我的任务':'任务'}{i.certainty==='tentative'?' · 暂定':''}</small><strong>{itemName(i)}</strong><span>{i.date} {i.start_time||''}{i.end_date&&i.end_date!==i.date?` — ${i.end_date}`:''} {i.end_time||''}</span></Link>)}</div></Overlay>}
 </section>;
}
