'use client';
import {useTabMotion} from '@/lib/motion';
import Link from '@/lib/tenant-navigation';
import {useEffect,useState} from 'react';
import {api} from '@/lib/api';
import {taskHref,taskState} from '@/lib/workspace';
import {useFeatures} from '@/lib/features';
import {Empty,Status} from './shell';
import {markTaskCardReminder} from './task-card-activity';

export function PersonalTasks({compact=false,onOpen}:{compact?:boolean;onOpen?:(id:string)=>void}){
 const [data,setData]=useState<any>({review:[],handling:[]}),[selectedView,setView]=useState<'review'|'handling'>('handling'),[error,setError]=useState(''),[loading,setLoading]=useState(true);
 const {flags,ready}=useFeatures();
 const showReview=ready&&flags.review&&flags.task_card_mode!=='simple';
 const [handlingReminder,setHandlingReminder]=useState<string|null>(null);
 const view=showReview?selectedView:'handling';
 useEffect(()=>{
  let alive=true,loading=false;
  const load=()=>{if(loading||document.visibilityState==='hidden')return;loading=true;
   return api('my-tasks').then(d=>{if(alive){setData(d);setError('');}}).catch(e=>{if(alive)setError(e.message);}).finally(()=>{loading=false;if(alive)setLoading(false);});
  };
  void load();
  const timer=window.setInterval(load,20000);
  window.addEventListener('focus',load);
  window.addEventListener('review-updated',load);
  return()=>{alive=false;clearInterval(timer);window.removeEventListener('focus',load);window.removeEventListener('review-updated',load);};
 },[showReview]);
 const motion=useTabMotion(view==='review'?0:1);
 const list=data[view];
 return <>{error&&<p className="error-box" role="alert">{error}</p>}<div ref={motion.tabs} className="personal-task-tabs" role="tablist" aria-label="我的待办分类">{([{id:'review',name:'需要审核'},{id:'handling',name:'需要处理'}] as const).filter(v=>showReview||v.id!=='review').map(v=><button role="tab" aria-selected={view===v.id} key={v.id} onClick={()=>{if(view!==v.id){motion.capture();setView(v.id);}}} className={view===v.id?'active':''}>{v.name}<span>{data[v.id].length}</span>{view===v.id&&<i className="motion-underline" data-motion-key="active-tab" aria-hidden="true"/>}</button>)}</div>
 <div ref={motion.content}>{loading?<Empty title="正在加载待办…"/>:list.length?<div className="list">{list.slice(0,compact?6:undefined).map((t:any)=>{
  if(t.reminder_id){
   const content=<span className="row-main"><strong>{t.title}</strong><small>{t.sender_name} 的提醒 · {t.project_name}{t.event_name?' · '+t.event_name:''}</small><span className="personal-reminder-body">{t.reminder_body}</span></span>;
   return <div className="list-row roomy personal-card-reminder" key={t.reminder_id}>
    {onOpen?<button type="button" className="todo-task-link" onClick={()=>onOpen(t.id)}>{content}</button>:<Link href={taskHref(t)}>{content}</Link>}
    <button type="button" className="btn btn-secondary btn-small" disabled={handlingReminder!==null} onClick={async()=>{
     setHandlingReminder(t.reminder_id);setError('');
     try{await markTaskCardReminder(t.reminder_id);setData((current:any)=>({...current,handling:current.handling.filter((row:any)=>row.reminder_id!==t.reminder_id)}));}
     catch(e:any){setError(e.message);}finally{setHandlingReminder(null);}
    }}>标记处理</button>
   </div>;
  }
  const row=<><span className="task-dot" data-task-state={taskState(t)}/><span className="row-main"><strong>{t.title}</strong><small>{t.project_name}{t.event_name?` · ${t.event_name}`:''} · 截止 {t.deadline_spec?.effective_date||t.deadline_spec?.date?.value||'待定'}</small></span>{view==='review'?<span className="pill">待我审核</span>:<Status value={taskState(t)}/>}</>;
  return onOpen?<button type="button" className="list-row roomy todo-task-link" onClick={()=>onOpen(t.id)} key={t.id}>{row}</button>:<Link href={taskHref(t)} className="list-row roomy" key={t.id}>{row}</Link>;
 })}</div>:<Empty title={view==='review'?'没有需要你审核的任务':'没有需要你处理的任务'}/>}
 {compact&&list.length>6&&<Link href="/tasks" className="text-link">查看全部 {list.length} 项 →</Link>}</div></>;
}
