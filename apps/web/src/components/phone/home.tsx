'use client';
import {useMemo,useRef,useState} from 'react';
import {CalendarDays,ChevronLeft,ChevronRight,Clock3,Sun} from 'lucide-react';
import Link from '@/lib/tenant-navigation';
import {calendarWeek,prepareCalendar} from '@/lib/calendar-layout';
import {useOrganizationRuntime} from '@/lib/organization-runtime';
import {phoneShortcuts} from '@/lib/navigation-assembly';
import {useStepMotion} from '@/lib/motion';
import {taskHref,taskStatus} from '@/lib/workspace';
import {MonthCalendar} from '../month-calendar';
import {Overlay} from '../workspace-ui';
import {Region} from '../region';

const day=86400000;
const weekdays='一二三四五六日';
type Entry={type:'task'|'event';label:string;date:string;id:string;event_id?:string;project_id?:string;project_name?:string;
 start_time?:string;end_date?:string;end_time?:string;certainty?:string;workflow_state?:string};
type Calendar={dated:Entry[];pending:Entry[];loading?:boolean};

function Schedule({calendar}:{calendar:Calendar}){
 const now=new Date(),today=Date.UTC(now.getFullYear(),now.getMonth(),now.getDate());
 const [offset,select]=useState(0);
 const [month,setMonth]=useState(false);
 const selected=today+offset*day,date=new Date(selected),index=(date.getUTCDay()+6)%7;
 const start=selected-index*day;
 const prepared=useMemo(()=>prepareCalendar(calendar.dated),[calendar.dated]);
 const {days}=useMemo(()=>calendarWeek(prepared,start),[prepared,start]);
 const motion=useStepMotion<HTMLDivElement>(start);
 const finger=useRef<{x:number;y:number}|null>(null);
 const items:Entry[]=days[index];
 const move=(weeks:number)=>select(previous=>previous+weeks*7);
 const {snapshot}=useOrganizationRuntime();
 const hour=now.getHours();
 const greeting=hour<6?'夜深了':hour<12?'上午好':hour<14?'中午好':hour<18?'下午好':'晚上好';
 return <>
  <section className="phone-day" aria-label="日程">
   <svg className="phone-hills" viewBox="0 0 220 120" aria-hidden="true">
    <circle cx="123" cy="55" r="22" fill="var(--org-taskInProgress)" opacity=".85"/>
    <path d="M5 110 Q46 79 77 78 T143 60 Q181 38 220 45V120H5" fill="currentColor" opacity=".15"/>
    <path d="M18 120 Q90 47 158 74 Q183 82 220 60V120" fill="currentColor" opacity=".21"/>
    <path d="M69 120 Q116 99 158 93 T220 67V120" fill="currentColor" opacity=".28"/>
    <path d="M72 35q6-1 10 4 2-6 9-7M98 22q4 0 7 3 2-5 7-5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"/>
   </svg>
   <div className="phone-greeting"><span>{greeting}，{snapshot?.actor?.display_name}</span>
    <button onClick={()=>setMonth(true)} aria-haspopup="dialog"><CalendarDays size={17}/>月历</button>
   </div>
   <div className="phone-date">
    <strong aria-live="polite">{date.getUTCMonth()+1}月{date.getUTCDate()}日</strong>
    <span>周{weekdays[index]}</span>
    {offset!==0&&<button onClick={()=>select(0)}>回今天</button>}
   </div>
   <div className="phone-week" ref={motion}
     onTouchStart={e=>{const t=e.touches[0];finger.current=e.touches.length===1?{x:t.clientX,y:t.clientY}:null;}}
     onTouchCancel={()=>finger.current=null}
     onTouchEnd={e=>{
      const point=finger.current,t=e.changedTouches[0];finger.current=null;
      if(!point||!t)return;
      const x=t.clientX-point.x,y=t.clientY-point.y;
      if(Math.abs(x)>48&&Math.abs(x)>Math.abs(y)*1.8)move(x<0?1:-1);
     }}>
    {days.map((entries,i)=>{
     const time=start+i*day,d=new Date(time);
     return <button key={i} aria-pressed={i===index} aria-current={time===today?'date':undefined}
      aria-label={`${d.getUTCMonth()+1}月${d.getUTCDate()}日，${entries.length} 项安排`} onClick={()=>select(offset+i-index)}>
      <span>{time===today?'今':weekdays[i]}</span><strong>{d.getUTCDate()}</strong>
      <span className="phone-marks">{entries.slice(0,3).map(entry=><i key={entry.type+entry.id}
        data-task-state={entry.type==='task'?taskStatus(entry.workflow_state).key:undefined}/>)}</span>
     </button>;
    })}
   </div>
   <div className="phone-agenda">
    <header><h2>{offset===0?'今日安排':'当天安排'}<small>{items.length}</small></h2>
     <button aria-label="上一周" onClick={()=>move(-1)}><ChevronLeft size={19}/></button>
     <button aria-label="下一周" onClick={()=>move(1)}><ChevronRight size={19}/></button>
    </header>
    {items.map(item=><Link key={item.type+item.id} href={item.type==='task'?taskHref(item):'/events/'+item.id}
     data-task-state={item.type==='task'?taskStatus(item.workflow_state).key:undefined}>
     <time>{item.type==='task'?'截止':item.start_time?.slice(0,5)||'全天'}</time>
     <span>{item.label}{item.certainty==='tentative'?'（暂定）':''}
      {item.project_name&&item.project_name!==item.label&&<small>{item.project_name}</small>}
     </span><ChevronRight size={17}/>
    </Link>)}
    {!items.length&&<p><Sun size={17}/>{calendar.loading?'正在读取日程…':'这一天暂无安排'}</p>}
    {!!calendar.pending.length&&<details><summary><Clock3 size={15}/>日期待定 · {calendar.pending.length} 项<ChevronRight size={16}/></summary>
     {calendar.pending.map(item=><Link key={item.type+item.id} href={item.type==='task'?taskHref(item):'/events/'+item.id}>{item.label}<ChevronRight size={16}/></Link>)}
    </details>}
   </div>
  </section>
  {month&&<Overlay title="月历" close={()=>setMonth(false)} className="phone-month">
   <MonthCalendar calendar={calendar}/>
  </Overlay>}
 </>;
}

export function PhoneHome({calendar}:{calendar:Calendar}){
 const {snapshot,ready}=useOrganizationRuntime();
 if(!snapshot)return null;
 const shortcuts=phoneShortcuts({managed:snapshot.brand.managed,flags:snapshot.features,ready});
 return <Region name="phone.home" items={{
  schedule:<Schedule calendar={calendar}/>,
  shortcuts:!!shortcuts.length&&<nav className="phone-shortcuts" data-many={shortcuts.length>=5||undefined} aria-label="快捷入口">
   {shortcuts.map(({href,id,icon:Icon,label})=><Link key={id} href={href}><Icon size={21}/>{label}</Link>)}
  </nav>,
 }}/>;
}
