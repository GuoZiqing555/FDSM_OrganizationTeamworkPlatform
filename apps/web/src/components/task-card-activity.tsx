'use client';
import {Region} from '@/components/region';
import {browserId} from '@/lib/browser-id';

import {useEffect,useRef,useState} from 'react';
import {Plus,Send} from 'lucide-react';
import {api,patch,post} from '@/lib/api';
import {LinkedTextarea,LinkifiedText} from './linkified-text';
import {useSharedWorkspace} from '@/lib/shared-workspace';
import {AssigneeControl} from './assignee-control';

type Message={id:string;body:string;sender_name:string;created_at?:string;mine?:boolean};
type Reminder=Message&{recipient_name:string;handled_at:string|null};
type SectionProps={taskId:string;state:string;title?:React.ReactNode;control?:React.ReactNode;flush?:()=>Promise<boolean>};
const time=(value:string)=>new Date(value).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false});
function useRequestId(){
 const request=useRef<{key:string;id:string}|null>(null);
 return (key?:string)=>{
  if(key===undefined){request.current=null;return;}
  if(request.current?.key!==key)request.current={key,id:browserId()};
  return request.current.id;
 };
}
export async function markTaskCardReminder(id:string){
 await patch(`task-card-reminders/${id}/handle`);
 window.dispatchEvent(new Event('review-updated'));
}

export function TaskMessageBoard({taskId,componentId,label,state,componentText,title,control,heading,flush,persisted=true,readOnly=false,sharedText}:SectionProps&{componentId:string;label:string;componentText?:Message[];heading?:React.ReactNode;persisted?:boolean;readOnly?:boolean;sharedText?:{value:string;change:(value:string)=>void}}){
 const [messages,setMessages]=useState<Message[]>([]),[before,setBefore]=useState<string|null>(null);
 const [text,setText]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true);
 const stream=useRef<HTMLDivElement>(null),init=useRef(false);
 const shared=useSharedWorkspace(),requestId=useRequestId(),route=`tasks/${taskId}/card-messages`;
 const query='?component_id='+encodeURIComponent(componentId);
 async function refresh(){
  const page=shared?.full?await shared.operation<{items:Message[];before:string|null}>({kind:'messages',task_id:taskId,component_id:componentId}):await api<{items:Message[];before:string|null}>(route+query);
  setMessages(current=>[...new Map([...current,...page.items].map(item=>[item.id,item])).values()]);
  if(!init.current){init.current=true;setBefore(page.before);requestAnimationFrame(()=>stream.current?.scrollTo({top:stream.current.scrollHeight}));}
 }
 useEffect(()=>{
  if(!persisted||readOnly){setLoading(false);return;}
  let live=true;
  const load=()=>{if(document.visibilityState==='visible')void refresh().then(()=>{if(live)setError('');}).catch(e=>{if(live)setError(e.message);}).finally(()=>{if(live)setLoading(false);});};
  load();const timer=window.setInterval(load,10000);
  return()=>{live=false;clearInterval(timer);};
 },[taskId,componentId,persisted,readOnly]);
 async function older(){
  if(!before||busy)return;
  setBusy(true);
  try{
   const page=shared?.full?await shared.operation<{items:Message[];before:string|null}>({kind:'messages',task_id:taskId,component_id:componentId,before}):await api<{items:Message[];before:string|null}>(route+query+'&before='+before);
   setBefore(page.before);setMessages(current=>[...new Map([...page.items,...current].map(item=>[item.id,item])).values()]);
  }catch(e:any){setError(e.message);}finally{setBusy(false);}
 }
 async function send(){
  const body=text.trim();if(!body||busy)return;
  setBusy(true);setError('');
  try{
   if(flush&&!await flush())return;
   const data={text:body,request_id:requestId(body),component_id:componentId};
   if(shared?.full)await shared.operation({kind:'message_add',task_id:taskId,body:data});else await post(route,data);
   requestId();setText('');await refresh();
   requestAnimationFrame(()=>stream.current?.scrollTo({top:stream.current.scrollHeight}));
  }catch(e:any){setError(e.message);}finally{setBusy(false);}
 }
 return <section className="task-subtask task-card-conversation" data-task-state={state} aria-label={label}>
  {heading||<header className="task-subtask-head">{title}{control}</header>}
  <div className="task-message-stream" ref={stream} role="log" aria-label="留言记录">
   {before&&<button type="button" disabled={busy} className="btn btn-quiet" onClick={()=>void older()}>加载更早留言</button>}
   {!sharedText&&!componentText?.length&&!messages.length&&<p className="muted">{loading?'正在读取留言…':'还没有留言'}</p>}
   {sharedText?<article className="task-message"><LinkedTextarea aria-label={label+'正文'} value={sharedText.value} rows={3} onChange={event=>sharedText.change(event.target.value)}/></article>:
    [...(componentText||[]),...messages].map(message=><article className={`task-message ${message.mine?'mine':''}`} key={message.id}>
    <small>{message.sender_name}{message.created_at&&' · '+time(message.created_at)}</small><p><LinkifiedText text={message.body}/></p>
   </article>)}
  </div>
  {error&&<p role="alert" className="error-text">{error}</p>}
  {!readOnly&&<div className="task-message-composer">
   <textarea rows={2} placeholder="写一条留言" aria-label="写一条留言" maxLength={2000} value={text} disabled={busy} onChange={e=>setText(e.target.value)}
    onKeyDown={e=>{if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)&&!e.nativeEvent.isComposing){e.preventDefault();void send();}}}/>
   <button type="button" className="task-upload-button" disabled={busy||!text.trim()} onClick={()=>void send()}><Send size={12}/>发送</button>
  </div>}
 </section>;
}

export function TaskCardReminder({taskId,title,state,people,control,flush}:SectionProps&{people:{id:string;display_name:string;org_unit?:string;username?:string}[]}){
 const [open,setOpen]=useState(false),[items,setItems]=useState<Reminder[]>([]),[recipient,setRecipient]=useState(''),[text,setText]=useState('');
 const [error,setError]=useState(''),[busy,setBusy]=useState(false);
 const shared=useSharedWorkspace(),requestId=useRequestId(),route=`tasks/${taskId}/card-reminders`;
 const refresh=()=>(shared?.full?shared.operation<Reminder[]>({kind:'reminders',task_id:taskId}):api<Reminder[]>(route)).then(setItems);
 useEffect(()=>{void refresh().catch(e=>setError(e.message));},[taskId]);
 async function send(){
  if(!recipient||!text.trim()||busy)return;
  setBusy(true);setError('');
  try{
   if(flush&&!await flush())return;
   const body={recipient_id:recipient,text:text.trim(),request_id:requestId(recipient+':'+text.trim())};
   if(shared?.full)await shared.operation({kind:'reminder_add',task_id:taskId,body});else await post(route,body);
   requestId();setOpen(false);setText('');setRecipient('');await refresh();
  }catch(e:any){setError(e.message);}finally{setBusy(false);}
 }
 return <section className="task-subtask task-card-conversation" data-task-state={state}>
  <header className="task-subtask-head">{title}<Region name="task.reminder.actions" items={{
    compose:<button type="button" className="task-upload-button" onClick={()=>setOpen(!open)} aria-expanded={open} disabled={busy}>{!open&&<Plus size={12} aria-hidden="true"/>}{open?'收起':'发送提醒'}</button>,
   }}/>{control}</header>
  {open&&<div className="task-reminder-composer task-download-editor">
   <AssigneeControl label="接收人" people={people} value={recipient?[recipient]:[]} onChange={ids=>setRecipient(ids[0]||'')} disabled={busy} single defaultDepartments={[]}/>
   <label>提醒意见<textarea rows={3} value={text} maxLength={2000} disabled={busy} onChange={e=>setText(e.target.value)} placeholder="填写希望对方处理的事项"/></label>
   <button type="button" className="task-upload-button" disabled={busy||!recipient||!text.trim()} onClick={()=>void send()}>确认发送</button>
  </div>}
  {error&&<p role="alert" className="error-text">{error}</p>}
  {!!items.length&&<div className="task-reminder-history">{items.map(item=><article key={item.id} className="task-card-reminder-row">
   <i className="task-timeline-dot" aria-hidden="true"/>
   <div><strong>{item.mine?item.sender_name+' 发给你':'发给 '+item.recipient_name}</strong><small>{item.created_at&&time(item.created_at)}</small>
   <p><LinkifiedText text={item.body}/></p></div>
   {item.mine&&!item.handled_at?<button type="button" className="btn btn-quiet btn-small" disabled={busy} onClick={async()=>{
    setBusy(true);setError('');try{await markTaskCardReminder(item.id);await refresh();}catch(e:any){setError(e.message);}finally{setBusy(false);}
   }}>标记处理</button>:<small>{item.handled_at?'已处理':'待处理'}</small>}
  </article>)}</div>}
 </section>;
}
