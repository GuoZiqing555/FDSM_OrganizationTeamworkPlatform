'use client';
import {Region} from '@/components/region';

import Link from '@/lib/tenant-navigation';
import {useCallback,useEffect,useRef,useState} from 'react';
import {ArrowRight,ClipboardCheck,RotateCcw} from 'lucide-react';
import {api,post} from '@/lib/api';
import {reviewStatusLabels,reviewDecisionLabels} from '@/lib/task-review-labels';
import {Empty,Shell} from '@/components/shell';
import {Pagination} from '@/components/pagination';

type ReviewRow={round_id:string;status:string;created_at:string;project_name:string;event_name?:string;task_id:string;task_title:string;component_label:string;submitter_name:string;recipients:any[];href:string;can_process:boolean};
const statusLabel:Record<string,string>={pending:reviewStatusLabels.pending,completed:reviewStatusLabels.completed};
const when=(value:string)=>new Intl.DateTimeFormat('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(value));

export default function ReviewBoardPage(){
 const [rows,setRows]=useState<ReviewRow[]>([]),[loading,setLoading]=useState(true),[error,setError]=useState(''),[busy,setBusy]=useState<string|null>(null);
 const [page,setPage]=useState(0),[status,setStatus]=useState(''),[total,setTotal]=useState(0),[more,setMore]=useState(false);
 const request=useRef(0),lock=useRef(false);
 const load=useCallback(async(quiet=false)=>{const id=++request.current;if(!quiet)setLoading(true);try{const result=await api<{items:ReviewRow[];page:number;total:number;has_more:boolean}>(`review-board?page=${page}&status=${status}`);if(id!==request.current)return;setRows(result.items);setTotal(result.total);setMore(result.has_more);setPage(result.page);setError('');}catch(e:any){if(id===request.current)setError(e.message);}finally{if(id===request.current)setLoading(false);}},[page,status]);
 useEffect(()=>{void load();const refresh=()=>void load(true),timer=window.setInterval(refresh,15000);window.addEventListener('focus',refresh);return()=>{request.current++;window.clearInterval(timer);window.removeEventListener('focus',refresh);};},[load]);
 async function withdraw(row:ReviewRow){
   if(!row.can_process||lock.current)return;
   if(!confirm('撤回这条送审？撤回后审核人的待审核通知也会一并撤下。'))return;
   lock.current=true;setBusy(row.round_id);setError('');
   try{await post(`tasks/${row.task_id}/reviews/${row.round_id}/withdraw`);await load(true);window.dispatchEvent(new Event('review-updated'));}
   catch(e:any){await load(true);setError(e.message);}
   finally{lock.current=false;setBusy(null);}
 }
 return <Shell title="审核表" action={<span className="muted">所有登录用户可查看</span>}>
   {error&&<div className="error-box" role="alert">{error}</div>}
   <section className="panel review-board-panel"><div className="panel-head"><div><div className="eyebrow">REVIEW BOARD</div><h3>送审列表 · {total}</h3></div><label>状态 <select aria-label="筛选审核状态" value={status} onChange={e=>{setPage(0);setStatus(e.target.value);}}><option value="">全部</option>{Object.entries(statusLabel).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label><ClipboardCheck size={20}/></div>
    {loading?<Empty title="正在加载审核表…"/>:!rows.length?<Empty title="暂无符合条件的送审"/>:<div className="review-board-scroll"><table className="review-board-table"><thead><tr><th>项目 / 活动 / 任务</th><th>送审情况</th><th>审核人</th><th>操作</th></tr></thead><tbody>{rows.map(row=><tr key={row.round_id}>
      <td><div className="review-board-path"><strong>{row.project_name}</strong><span className="review-board-node">{row.event_name||'项目任务'}</span><span className="review-board-task">{row.task_title} · {row.component_label}</span></div></td>
      <td><div className="review-board-meta"><span className={`status status-${row.status}`}>{statusLabel[row.status]||row.status}</span><span>{row.submitter_name}</span><time>{when(row.created_at)}</time></div></td>
      <td><div className="review-board-recipients">{row.recipients.map(person=><span key={person.account_id}>{person.display_name} · {reviewDecisionLabels[person.decision]}</span>)}</div></td>
      <td><div className="review-board-actions"><Region name="review.actions" items={{
   open:<Link className="btn btn-small btn-secondary" href={row.href}>打开任务 <ArrowRight size={14}/></Link>,
   withdraw:row.can_process&&<button className="btn btn-small btn-quiet" disabled={!!busy} onClick={()=>void withdraw(row)}><RotateCcw size={14}/>{busy===row.round_id?'撤回中…':'撤回送审'}</button>,
  }}/></div></td>
    </tr>)}</tbody></table></div>}
   </section><Pagination page={page} totalPages={Math.ceil(total/25)} hasMore={more} onChange={setPage} disabled={loading}/>
 </Shell>;
}
