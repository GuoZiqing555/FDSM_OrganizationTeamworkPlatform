'use client';
import Link from '@/lib/tenant-navigation';
import {useRouter} from '@/lib/tenant-navigation';
import {useEffect,useMemo,useState} from 'react';
import {CheckCheck} from 'lucide-react';
import {api,patch} from '@/lib/api';
import {Empty,Shell} from '@/components/shell';
import {TaskDialog} from '@/components/task-dialog-redesign';
import {Region} from '@/components/region';
import {Pagination} from '@/components/pagination';
import {markTaskCardReminder} from '@/components/task-card-activity';

type Notification={id:string;kind:string;title:string;body:string|null;href:string;read_at:string|null;created_at:string;context?:string;notification?:boolean;reminder_id?:string;reminder_handled_at?:string|null};
type PageResult={items:Notification[];page:number;page_count?:number;has_more:boolean;unread_count:number;day:string|null};
const kindLabel:Record<string,string>={action_task:'待处理',review_pending:'待审核',review_result:'审核结果',assignment:'负责人变更',event_approaching:'活动提醒',key_deadline:'关键事项',event_followup:'活动后续',push_deadline:'推送截止',task:'任务更新',reminder:'提醒'};
function dayLabel(value:string){return new Date(value).toLocaleDateString('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'long',day:'numeric',weekday:'short'});}
function timeLabel(value:string){return new Date(value).toLocaleTimeString('zh-CN',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit'});}

function linkedTask(href:string) {
 if(!href.startsWith('/')||href.startsWith('//'))return null;
 const url=new URL(href,'http://localhost');
 const task=url.pathname.match(/^\/tasks\/([a-f0-9-]{36})\/?$/i)?.[1]||
  ( /^\/(?:events|projects)\/[a-f0-9-]{36}\/?$/i.test(url.pathname)?url.searchParams.get('task'):null );
 return task&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(task)?task:null;
}

export default function NotificationsPage(){
 const router=useRouter();
 const [openTask,setOpenTask]=useState<string|null>(null);
 const [handling,setHandling]=useState<string|null>(null);
 const [page,setPage]=useState(0),[result,setResult]=useState<PageResult>({items:[],page:0,has_more:false,unread_count:0,day:null}),[error,setError]=useState(''),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false);
 useEffect(()=>{
  let controller:AbortController|undefined;
  const load=()=>{
   controller?.abort();const request=new AbortController();controller=request;
   api<PageResult>('notifications?page='+page+'&include_tasks=true',{signal:request.signal}).then(data=>{
    if(request.signal.aborted)return;
    setResult(data);setError('');
    if(data.page!==page)setPage(data.page);
   }).catch(error=>{if(!request.signal.aborted)setError(error.message);}).finally(()=>{if(!request.signal.aborted)setLoading(false);});
  };
  setLoading(true);load();
  const timer=window.setInterval(()=>{if(document.visibilityState==='visible')load();},20000);
  window.addEventListener('focus',load);window.addEventListener('review-updated',load);
  return()=>{controller?.abort();window.clearInterval(timer);window.removeEventListener('focus',load);window.removeEventListener('review-updated',load);};
 },[page]);
 const refresh=async()=>{window.dispatchEvent(new Event('review-updated'));};
 async function markRead(id:string){try{await api('notifications/'+id+'/read',{method:'PATCH'});setResult(current=>({...current,unread_count:Math.max(0,current.unread_count-(current.items.find(item=>item.id===id&&!item.read_at)?1:0)),items:current.items.map(item=>item.id===id?{...item,read_at:new Date().toISOString()}:item)}));refresh();}catch(e:any){setError(e.message);}}
 async function markAll(){setBusy(true);try{await patch('notifications/read-all');setResult(current=>({...current,unread_count:0,items:current.items.map(item=>({...item,read_at:item.read_at||new Date().toISOString()}))}));refresh();}catch(e:any){setError(e.message);}finally{setBusy(false);}}
 const grouped=useMemo(()=>result.items.reduce<Record<string,Notification[]>>((acc,item)=>{const key=dayLabel(item.created_at);(acc[key] ||= []).push(item);return acc;},{}),[result.items]);
 function view(item:Notification) {
  const task=linkedTask(item.href);
  const read=()=>{if(item.notification!==false&&!item.read_at)void markRead(item.id);};
  return task?<button type="button" className="notification-open" aria-label={'打开'+item.title} onClick={()=>{read();setOpenTask(task);}}></button>:
   <Link className="notification-open" aria-label={'打开'+item.title} href={item.href} onClick={read}></Link>;
 }
 async function handle(id:string){
  setHandling(id);
  try{await markTaskCardReminder(id);await refresh();}
  catch(e:any){setError(e.message);}finally{setHandling(null);}
 }
 return <Shell title="待办清单" action={<Region name="notifications.actions" items={{
   markAllRead:<button className="btn btn-quiet" disabled={busy||!result.unread_count} onClick={markAll}><CheckCheck size={15}/>全部已读</button>,
  }}/>}>
   {error&&<p className="error-box" role="alert">{error}</p>}
   <section className="panel notification-panel">
    {loading?<Empty title="正在加载待办清单…"/>:!result.items.length?<Empty title="暂无待办或提醒"/>:<div className="notification-list">{Object.entries(grouped).map(([day,items])=><div key={day} className="notification-day"><div className="notification-day-label">{day}</div>{items.map(item=><article className={`notification-row ${item.read_at?'is-read':''}`} key={item.id}>
     <span className={`notification-dot ${item.read_at?'read':''}`}/>
     <div className="notification-main"><div className="notification-title"><strong>{item.title}</strong><span className="type-chip">{item.reminder_handled_at?'已处理':kindLabel[item.kind]||'提醒'}</span></div>{item.body&&<p>{item.body}</p>}<small>{[item.context,timeLabel(item.created_at)].filter(Boolean).join(' · ')}</small></div>
     <Region name="notification.actions" items={{
      acknowledge:item.reminder_id&&!item.reminder_handled_at?<button className="btn btn-small btn-quiet notification-handle" disabled={handling!==null} onClick={()=>void handle(item.reminder_id!)}>标记处理</button>:item.notification!==false&&!item.read_at&&<button className="btn btn-small btn-quiet notification-handle" onClick={()=>markRead(item.id)}>标记已读</button>,
      open:view(item),
     }}/>
    </article>)}</div>)}</div>}
   </section>
   {(page>0||result.has_more)&&<Pagination page={page} totalPages={result.page_count} hasMore={result.has_more} onChange={setPage} disabled={loading} previousLabel="较新" nextLabel="更早"/>}
  <TaskDialog id={openTask} close={()=>setOpenTask(null)} changed={refresh} onNavigate={href=>{setOpenTask(null);router.push(href);}}/>
 </Shell>;
}
