'use client';
import {Region} from '@/components/region';
import {useEffect,useRef,useState,ReactNode} from 'react';
import {createPortal} from 'react-dom';
import Link from '@/lib/tenant-navigation';
import {useSharedWorkspace} from '@/lib/shared-workspace';
import {api,post} from '@/lib/api';
import {Overlay} from './workspace-ui';
import {LinkifiedText} from './linkified-text';
import {ReviewRecipientPicker} from './review-recipient-picker';
import {reviewStatusLabels,reviewDecisionLabels} from '@/lib/task-review-labels';

const actionNames:Record<string,string>={submitted:'送审',commented:'提交意见'};
const stamp=(value:string)=>new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(value));

export function TaskReview({taskId,version,item,state,canEdit,people,removeControl,onChange,flush,refresh,setTaskBusy}:{
 taskId:string;version:number;item:any;state:string;canEdit:boolean;people:any[];removeControl:ReactNode;
 onChange:(value:any)=>void;flush:()=>Promise<boolean>;refresh:()=>Promise<void>;setTaskBusy:(busy:boolean)=>void;
}){
 const [rounds,setRounds]=useState<any[]>([]),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const [opinion,setOpinion]=useState(''),[submissionNote,setSubmissionNote]=useState('');
 const [submitting,setSubmitting]=useState(false),[selected,setSelected]=useState<string[]>([]);
 const actionLock=useRef(false);
 const shared=useSharedWorkspace();
 const load=()=>(shared?.full?shared.operation<any[]>({kind:'reviews',task_id:taskId}):api<any[]>(`tasks/${taskId}/reviews`)).then(value=>setRounds(value.filter(r=>r.component_id===item.id)));
 useEffect(()=>{load().catch(e=>setError(e.message));},[taskId,item.id,version]);
 const latest=rounds[0];
 async function act(action:'submitted'|'commented'){
   if(actionLock.current)return;
   actionLock.current=true;setBusy(true);setError('');
   try{
     if(canEdit&&!await flush())throw Error('任务修改尚未保存，请先处理保存错误');
     setTaskBusy(true);
     if(action==='submitted'){
       const body={component_id:item.id,comment:submissionNote,recipient_ids:selected};
       if(shared?.full)await shared.operation({kind:'review_submit',task_id:taskId,body});else await post(`tasks/${taskId}/reviews`,body);
       setSubmitting(false);setSelected([]);setSubmissionNote('');
     }else{
       const body={action,comment:opinion.trim()};
       if(shared?.full)await shared.operation({kind:'review_act',task_id:taskId,round_id:latest.id,body});else await post(`tasks/${taskId}/reviews/${latest.id}/actions`,body);
       setOpinion('');
     }
     await load();await refresh();window.dispatchEvent(new Event('review-updated'));
   }catch(e:any){setError(e.message);}finally{actionLock.current=false;setBusy(false);setTaskBusy(false);}
 }
 async function withdraw(){
   if(!latest||busy)return;setBusy(true);setError('');
   try{if(!await flush())throw Error('任务修改尚未保存，请先处理保存错误');setTaskBusy(true);if(shared?.full)await shared.operation({kind:'review_withdraw',task_id:taskId,round_id:latest.id});else await post(`tasks/${taskId}/reviews/${latest.id}/withdraw`);await load();await refresh();window.dispatchEvent(new Event('review-updated'));}catch(e:any){setError(e.message);}finally{setBusy(false);setTaskBusy(false);}
 }
 return <section className="task-subtask" data-task-state={state}>
   <div className="task-subtask-head"><input aria-label="送审组件名称" className="task-subtask-title-input" style={{width:`${Math.max(2,Array.from(item.label||'送审').length)}em`}} value={item.label} disabled={!canEdit||busy} onChange={e=>onChange({label:e.target.value})}/>
     <Region name="task.review.actions" items={{
    send:<button type="button" className="task-upload-button task-review-submit" disabled={!canEdit||busy||latest?.status==='pending'}
       onClick={()=>{setSelected([]);setError('');setSubmitting(true);}}>+送审</button>,
    withdraw:canEdit&&latest?.can_withdraw&&<button type="button" className="task-upload-button" disabled={busy} onClick={()=>void withdraw()}>撤回送审</button>,
   }}/>
     {removeControl}
   </div>
   {error&&!submitting&&<p className="error-box" role="alert">{error}</p>}
   {submitting&&createPortal(<Overlay title="选择审核人" close={()=>{if(!busy){setSubmitting(false);setError('');}}} className="review-recipient-dialog">
    <ReviewRecipientPicker people={people} value={selected} onChange={setSelected}
     onSubmit={()=>void act('submitted')} onClose={()=>{setSubmitting(false);setError('');}} busy={busy} error={error}/>
   </Overlay>,document.body)}
   {latest?.can_review?<div className="task-review-opinion">
    <textarea aria-label="个人意见" className="task-inline-text" rows={2} maxLength={10000} placeholder="填写个人意见" value={opinion} disabled={busy} onChange={e=>setOpinion(e.target.value)}/>
    <button type="button" className="task-upload-button" disabled={busy||!opinion.trim()} onClick={()=>void act('commented')}>{busy?'提交中…':'提交意见'}</button>
   </div>:canEdit&&latest?.status!=='pending'&&<textarea aria-label="送审说明" className="task-inline-text" rows={2} maxLength={10000} placeholder="填写送审说明（可留空）" value={submissionNote} disabled={busy} onChange={e=>setSubmissionNote(e.target.value)}/>}
   {rounds.map((round,index)=><div className="task-review-round" key={round.id}>
     <p className="task-review-hint">第 {rounds.length-index} 轮 · {reviewStatusLabels[round.status]} · {round.recipients.map((r:any)=>`${r.display_name}（${reviewDecisionLabels[r.decision]}）`).join('、')}</p>
     <div className="task-upload-history">{round.history.map((record:any)=><div className="task-review-record" key={record.id}><i className="task-timeline-dot"/><div>
       {record.person_id?<Link href={`/people/${record.person_id}`}>{record.display_name}</Link>:<span>{record.display_name}</span>} 于 <time>{stamp(record.created_at)}</time> {actionNames[record.action]||record.action}
       {record.recipient_ids?.length>0&&<> → {record.recipient_ids.map((id:string)=>people.find(p=>p.id===id)?.display_name||'审核人').join('、')}</>}
       {record.comment&&<p className="task-review-comment"><LinkifiedText text={record.comment}/></p>}
     </div></div>)}</div>
   </div>)}
 </section>;
}
