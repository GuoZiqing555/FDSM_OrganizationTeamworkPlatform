'use client';

import Link from '@/lib/tenant-navigation';
import {useEffect,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {blueEventIds} from '@/lib/event-timeline';
import {activityTypes} from '@/lib/organization-templates';
import {Empty} from './shell';
import {ProjectAddTask,ProjectTask} from './workspace-ui';
import {useSharedWorkspace} from '@/lib/shared-workspace';

type TimelineEvent={
 id:string;canonical_name?:string|null;event_type?:string;name_tentative?:boolean;
 time_spec?:{date?:{value?:string|null;certainty?:string};end_date?:{value?:string|null;certainty?:string};time_of_day?:{start?:string;end?:string}};
 location_spec?:{value?:string|null;certainty?:string};
};
type TimelineTask={id:string;event_id?:string|null;title:string;workspace?:{template_key?:string;state?:string};workflow_state?:string};
type TimelineProps={
 events:TimelineEvent[];tasks:TimelineTask[];
 openTask:(id:string,eventId?:string)=>void;
 editTasks?:(eventId:string)=>void;
 editEvents?:()=>void;
 selectEvent?:(eventId:string)=>void;
};

function dateLabel(event:TimelineEvent){
 const value=event.time_spec?.date?.value;
 if(!value)return event.event_type==='milestone'?null:<strong>时间待定</strong>;
 const [year,month,day]=value.split('-');
 return <><strong>{Number(month)}月{Number(day)}日</strong><small>{year}</small></>;
}

export function ProjectTimeline({events,tasks,openTask,editTasks,editEvents,selectEvent}:TimelineProps){
 const shared=useSharedWorkspace();
 const timelineRef=useRef<HTMLDivElement>(null);
 const [now,setNow]=useState(()=>Date.now());
 const blueNodes=blueEventIds(events,now);
 useEffect(()=>{
  const timer=window.setInterval(()=>setNow(Date.now()),60000);
  return()=>window.clearInterval(timer);
 },[]);
 useLayoutEffect(()=>{
  const timeline=timelineRef.current;
  if(!timeline||!events.length)return;
  const measure=()=>{
   const nodes=Array.from(timeline.querySelectorAll<HTMLElement>('.event-block'));
   if(!nodes.length)return;
   const origin=timeline.getBoundingClientRect();
   const top=nodes[0].getBoundingClientRect().top-origin.top-12;
   const height=nodes[nodes.length-1].getBoundingClientRect().bottom-origin.top+12-top;
   let start=0;
   const stops=nodes.map((node,index)=>{
    const end=index===nodes.length-1?height:node.getBoundingClientRect().bottom-origin.top-top;
    const color=node.closest('.is-past')?'var(--org-taskDone)':'var(--org-taskDeferred)';
    const stop=`${color} ${start}px,${color} ${end}px`;
    start=end;
    return stop;
   });
   timeline.style.setProperty('--spine-top',`${top}px`);
   timeline.style.setProperty('--spine-height',`${height}px`);
   timeline.style.setProperty('--spine-colors',stops.join(','));
  };
  measure();
  const observer=new ResizeObserver(measure);
  observer.observe(timeline);
  timeline.querySelectorAll('.project-event-row').forEach(row=>observer.observe(row));
  return()=>observer.disconnect();
 },[events,now]);
 function eventControl(event:TimelineEvent,className:string,children:ReactNode,label?:string){
  if(selectEvent)return <button type="button" className={className} aria-label={label} disabled={!editEvents} onClick={()=>selectEvent(event.id)}>{children}</button>;
  return <Link className={className} href={shared?shared.eventHref(event.id):`/events/${event.id}`} aria-label={label}>{children}</Link>;
 }
 const projectTasks=tasks.filter(task=>!task.event_id);
 return <>
  <section className="project-structure" data-motion-timeline aria-label="项目关键节点和任务时间轴">
   <div className="structure-label">关键节点</div>
   <div className="project-timeline" ref={timelineRef}>
    {!!events.length&&<div className="project-spine" aria-hidden="true"/>}
    {!events.length&&<Empty title="暂无节点">{editEvents&&'点击下方「编辑活动节点」添加第一个节点。'}</Empty>}
    {events.map(event=>{
     const past=blueNodes.has(event.id);
     const name=event.canonical_name||'名称待定';
     const related=tasks.filter(task=>task.event_id===event.id);
     const date=selectEvent?<small>{activityTypes.find(type=>type.value===event.event_type)?.label}</small>:dateLabel(event);
     return <div className={`project-event-row ${past?'is-past':''}`} key={event.id}>
      {eventControl(event,'event-date-label',<>{date}{event.time_spec?.date?.value&&event.time_spec.date.certainty==='tentative'&&<em>暂定</em>}
       {!['online_activity','milestone'].includes(event.event_type||'')&&event.location_spec?.value&&<span className="event-location-label">
        {event.location_spec.value}{event.location_spec.certainty==='tentative'?'（暂定）':''}
       </span>}</>,selectEvent?`编辑${name}`:`查看${name}详情`)}
      <div className={`event-rail-node ${past?'is-past':''}`}>
       {eventControl(event,'event-block',<>{name}{event.name_tentative&&<small>名称暂定</small>}</>)}
      </div>
      <div className="event-task-grid"><div className="event-task-list">
       {related.map(task=><ProjectTask key={task.id} task={task} onOpen={()=>openTask(task.id,event.id)}/>)}
       {editTasks&&<ProjectAddTask onOpen={()=>editTasks(event.id)}/>}
      </div></div>
     </div>;
    })}
    {editEvents&&<button type="button" className="timeline-new-event" onClick={editEvents}>编辑活动节点</button>}
   </div>
  </section>
  {projectTasks.length>0&&<section className="project-unassigned panel"><h3>未归入 event 的 task</h3>
   <div className="event-task-list">{projectTasks.map(task=><ProjectTask key={task.id} task={task} onOpen={()=>openTask(task.id)}/>)}</div></section>}
 </>;
}
