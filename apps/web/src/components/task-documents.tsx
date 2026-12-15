'use client';
import {tenantAbsolute} from '@/lib/tenant-path';

import {useCallback,useEffect,useState,MouseEvent} from 'react';
import {useRouter} from '@/lib/tenant-navigation';
import Link from '@/lib/tenant-navigation';
import {useWorkspaceRequests} from '@/lib/workspace-requests';
import {useSharedWorkspace} from '@/lib/shared-workspace';
import {Region} from './region';
import {documentTypes} from '@/lib/assembly';
export function TaskDocuments({taskId,componentId,canEdit,flush}:{taskId:string;componentId:string;canEdit:boolean;flush:()=>Promise<boolean>}){
 const router=useRouter();
 const shared=useSharedWorkspace(),{api,post}=useWorkspaceRequests();
 const docHref=(id:string)=>shared?.full?shared.documentHref(id):'/documents/'+id;
 const open=async(event:MouseEvent<HTMLDivElement>)=>{
   const link=(event.target as HTMLElement).closest<HTMLAnchorElement>('a[href]');
   if(!link||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
   event.preventDefault();event.stopPropagation();
   try{if(canEdit&&!await flush())return;router.push(link.getAttribute('href')!);}catch(e:any){setError(e.message);}
 };
 const [rows,setRows]=useState<any[]>([]),[error,setError]=useState(''),[busy,setBusy]=useState(false),[share,setShare]=useState('');
 const load=useCallback(()=>api<any>('documents?limit=100&task_id='+taskId+'&component_id='+encodeURIComponent(componentId)).then(r=>setRows(r.items)).catch(e=>setError(e.message)),[taskId,componentId,api]);
 useEffect(()=>{void load();const timer=setInterval(load,5000);return()=>clearInterval(timer);},[load,taskId]);
 const create=async(kind:keyof typeof documentTypes)=>{setBusy(true);try{if(!await flush())return;const doc=await post<any>('documents',{kind,title:documentTypes[kind].initialTitle,task_id:taskId,component_id:componentId});router.push(docHref(doc.id));}catch(e:any){setError(e.message);}finally{setBusy(false);}};
 const publish=async(id:string,value:boolean)=>{setBusy(true);try{const r=await post<any>('documents/'+id+'/publication',{published:value});if(value)setShare(tenantAbsolute(r.path,shared?.hostOrigin));await load();setError('');}catch(e:any){setError(e.message);}finally{setBusy(false);}};
 return <div className="task-document-component" onClickCapture={event=>void open(event)}>{error&&<p className="error-box">{error}</p>}<div className="task-document-buttons">
 <Region name="task.document.actions" items={Object.fromEntries(
  (Object.keys(documentTypes) as (keyof typeof documentTypes)[]).map(kind=>[kind,<button type="button" className="btn btn-secondary btn-small" disabled={!canEdit||busy} onClick={()=>void create(kind)}>新建{documentTypes[kind].taskLabel}</button>])
 )}/></div>
 <div className="task-document-list">{rows.map(row=>row.kind!=='survey'?<Link href={docHref(row.id)} key={row.id}><strong>{row.title}</strong><small>打开{row.kind==='sheet'?'表格':'文档'} ↗</small></Link>:<article key={row.id} className="task-survey-card"><div><strong>{row.title}</strong><small>{row.response_count||0} 人已作答 · {row.published?'已发布':'未发布 / 已暂停'}</small></div><div className="task-document-buttons"><Region name="task.document.actions" items={{
 edit:<Link href={docHref(row.id)}>编辑问卷</Link>,
 results:<Link href={docHref(row.id)+(shared?.full?'&':'?')+'mode=results'}>实时结果</Link>,
 publish:<button type="button" disabled={!canEdit||busy} onClick={()=>void publish(row.id,true)}>发布问卷</button>,
 pause:<button type="button" disabled={!canEdit||busy||!row.published} onClick={()=>void publish(row.id,false)}>暂停作答</button>,
 }}/></div></article>)}{!rows.length&&<small className="muted">选择类型，为这个任务新建在线文档。</small>}</div>
 {share&&<div className="doc-share-link"><input aria-label="问卷链接" value={share} readOnly onFocus={e=>e.target.select()}/><button type="button" onClick={()=>navigator.clipboard.writeText(share).catch(()=>setError('请选中链接手动复制'))}>复制链接</button></div>}</div>;
}
