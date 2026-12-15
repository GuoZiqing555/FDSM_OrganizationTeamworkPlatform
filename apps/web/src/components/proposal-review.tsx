'use client';
import {Region} from '@/components/region';
import {browserId} from '@/lib/browser-id';

import {tenantSessionStorage,tenantPath} from '@/lib/tenant-path';

import Link from '@/lib/tenant-navigation';
import {useCallback,useEffect,useRef,useState} from 'react';
import {Check,MessageSquare,X,ArrowUpRight,Layers} from 'lucide-react';
import {api,post} from '@/lib/api';
import {ProposalContent} from './proposal-content';
import {ProposalGroups} from './proposal-groups';
import type {DraftField} from '@/lib/proposal-groups';
import {assistantDisplayText} from '@/lib/assistant-display';
import {useFeatures} from '@/lib/features';
export function ProposalReview({id,compact=false,onOpenTask,onRevise}:{id:string;compact?:boolean;onOpenTask?:(id:string)=>void;onRevise?:(proposal:any,prompt:string)=>void}){
 const [proposal,setProposal]=useState<any>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
 const executeKey=useRef<string|null>(null),executeScope=useRef(''),actionLock=useRef(false);
 useEffect(()=>{executeKey.current=null;},[id,proposal?.revision]);
 const load=useCallback(async()=>{const p=await api(`proposals/${id}`);setProposal(p);return p;},[id]);
 useEffect(()=>{let live=true;api(`proposals/${id}`).then(p=>{if(live)setProposal(p);}).catch(e=>{if(live)setError(e.message);});const refresh=()=>load().catch(()=>{});window.addEventListener('focus',refresh);window.addEventListener('assistant-draft-updated',refresh);return()=>{live=false;window.removeEventListener('focus',refresh);window.removeEventListener('assistant-draft-updated',refresh);};},[id,load]);
 async function action(fn:()=>Promise<any>){if(actionLock.current)return;actionLock.current=true;setBusy(true);setError('');setMessage('');try{await fn();await load();window.dispatchEvent(new Event('assistant-draft-updated'));}catch(e:any){setError(e.message);await load().catch(()=>{});}finally{actionLock.current=false;setBusy(false);}}
 async function saveField(edit:DraftField,value:any){
  if(actionLock.current)throw new Error('正在保存，请稍候');
  actionLock.current=true;
  setBusy(true);setError('');
  try{await post(`ai/proposals/${id}/edit`,{expected_revision:proposal.revision,item_id:edit.item_id,field:edit.field,value});await load();window.dispatchEvent(new Event('assistant-draft-updated'));}finally{actionLock.current=false;setBusy(false);}
 }
 const decide=(item:any,decision:string)=>decision==='accepted'?execute([item.id]):action(()=>post(`proposals/items/${item.id}/review`,{decision,expected_revision:proposal.revision}));
 const pending=proposal?.items.filter((i:any)=>i.execution_status==='pending')||[];
 const {flags,ready}=useFeatures();
 const canRevise=ready&&flags.ai&&proposal?.assistant_meta?.version===2&&!proposal.items.some((i:any)=>i.execution_status==='completed');
 function revise(prompt=''){if(onRevise)onRevise(proposal,prompt);else{tenantSessionStorage.setItem('assistant_revision_prompt',prompt);window.location.href=tenantPath(`/ai?draft=${id}`);}}
 async function execute(itemIds?:string[]){await action(async()=>{
  const scope=itemIds?[...itemIds].sort().join(','):'all';
  if(scope!==executeScope.current){executeKey.current=null;executeScope.current=scope;}
  executeKey.current||=browserId();
  const result=await post(`proposals/${id}/accept-execute`,{expected_revision:proposal.revision,...(itemIds?{item_ids:itemIds}:{})},{'Idempotency-Key':executeKey.current});
  executeKey.current=null;
  const completed=result.results.filter((r:any)=>r.status==='completed').length;
  if(result.results.some((r:any)=>['conflicted','blocked'].includes(r.status)))setMessage(`${completed?`已执行 ${completed} 项。`:''}部分内容已变化，相关修改及其后续项尚未执行，请重新核对。`);
  else setMessage(`已采纳并执行。${result.continuation?.resumed?'正在继续处理剩余事项。':result.continuation?.message||''}`);
 });}
 return <div className={`proposal-review ai-draft ${compact?'is-compact':''}`}>
 {error&&<p role="alert" className="error-box">{error}</p>}{!proposal&&!error&&<p className="muted">正在读取修改草案…</p>}
 {proposal&&<><header className="ai-draft-head"><div><Layers size={15}/><strong>修改草案</strong></div>{canRevise&&<button type="button" disabled={busy} onClick={()=>revise()}><MessageSquare size={14}/>告诉 AI 如何修改</button>}</header>
 {(proposal.assistant_meta?.summary||!!proposal.assistant_meta?.assumptions?.length)&&<details className="ai-draft-basis"><summary>补充说明</summary>{proposal.assistant_meta.summary&&<p>{assistantDisplayText(proposal.assistant_meta.summary)}</p>}{proposal.assistant_meta.assumptions?.map((s:string,i:number)=><p key={i}>{assistantDisplayText(s)}</p>)}</details>}
 <ProposalGroups items={proposal.items} busy={busy} onSave={canRevise?saveField:undefined} decide={(items,decision)=>decision==='accepted'?void execute(items.map(i=>i.id)):void action(()=>post(`proposals/${id}/batch-review`,{item_ids:items.map(i=>i.id),decision,expected_revision:proposal.revision}))} renderItem={(item:any,showDiff:boolean)=><article className={`operation-card ${item.execution_status==='completed'?'is-executed':item.review_status==='rejected'?'is-rejected':''}`} key={item.id}>{showDiff&&<div className="operation-card-head"><strong>{assistantDisplayText(item.label)}</strong><span>{item.execution_status==='completed'?'已执行':item.execution_status==='conflicted'?'需要重新核对':({accepted:'已选择',rejected:'不采用',deferred:'稍后',pending:'待确认'} as any)[item.review_status]}</span></div>}{showDiff&&<ProposalContent item={item} onSave={canRevise?saveField:undefined} busy={busy}/>}
 {item.error&&<p className="error-box">{assistantDisplayText(item.error)}</p>}
 {item.execution_status!=='completed'&&<div className="operation-decisions"><Region name="proposal.actions" items={{
    accept:<button type="button" aria-pressed={item.review_status==='accepted'} disabled={busy||item.execution_status==='conflicted'} onClick={()=>void decide(item,'accepted')}><Check size={13}/>采用</button>,
    reject:<button type="button" aria-pressed={item.review_status==='rejected'} disabled={busy} onClick={()=>void decide(item,'rejected')}><X size={13}/>不采用</button>,
    revise:canRevise&&showDiff&&<button type="button" disabled={busy} title="告诉 AI 如何调整这一项" aria-label="告诉 AI 如何调整这一项" onClick={()=>revise(`只调整「${item.payload.preview?.path?.join(' > ')||item.label}」：`)}><MessageSquare size={13}/></button>,
   }}/></div>}
 {item.execution_status==='completed'&&item.target_id&&!item.kind.endsWith('.delete')&&<div className="assistant-result-links">{(item.kind.startsWith('task.')||item.kind==='asset.attach')&&onOpenTask?<button type="button" className="assistant-open-task" onClick={()=>onOpenTask(item.target_id)}>打开任务<ArrowUpRight size={14}/></button>:<Link className="assistant-open-task" href={`/${item.kind.startsWith('document.')?'documents':item.kind.startsWith('project.')?'projects':item.kind.startsWith('event.')?'events':item.kind.startsWith('asset.')?'assets':'tasks'}/${item.target_id}`}>查看结果<ArrowUpRight size={14}/></Link>}</div>}
 </article>}/>
 <footer className="operation-review-footer"><Region name="proposal.actions" items={{
    execute:!!pending.length&&<button type="button" className="btn btn-primary" disabled={busy} onClick={()=>void execute()}>{busy?'正在处理…':'全部采纳并执行'}<Check size={14}/></button>,
    open:compact&&<Link href={`/proposals/${id}`}>展开草案 ↗</Link>,
   }}/></footer>
 </>}{message&&<p role="status" className="ai-draft-receipt">{message}</p>}

 </div>;
}
