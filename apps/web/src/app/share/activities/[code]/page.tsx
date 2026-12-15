'use client';

import {useEffect,useRef,useState} from 'react';
import {useParams} from '@/lib/tenant-navigation';
import {Copy} from 'lucide-react';
import {api} from '@/lib/api';
import '@/app/sharing/sharing.css';

export default function ActivityShareLinkPage(){
 const {code}=useParams<{code:string}>();
 const [status,setStatus]=useState<'loading'|'available'|'unavailable'>('loading');
 const [error,setError]=useState('');
 const [url,setUrl]=useState('');
 const [copied,setCopied]=useState(false);
 const output=useRef<HTMLInputElement>(null);
 useEffect(()=>{
  if(!/^[a-f0-9]{48}$/.test(code)){setError('组织分享链接无效');setStatus('unavailable');return;}
  const controller=new AbortController();
  setUrl(location.origin+location.pathname+location.search);
  setStatus('loading');
  void api(`public/activity-links/${code}`,{signal:controller.signal}).then(()=>{
   if(!controller.signal.aborted)setStatus('available');
  }).catch(problem=>{
   if(!controller.signal.aborted){setError(problem.message);setStatus('unavailable');}
  });
  return()=>controller.abort();
 },[code]);
 return <main className="share-public">
  <header><h1>组织分享</h1></header>
  {status==='loading'?<p role="status" className="muted">正在检查分享链接…</p>:status==='unavailable'?<p role="alert" className="error-box">{error}</p>:
   <section className="panel shared-event shared-form">
    <p>在接收组织的工作台选择「获取别的组织的项目」，粘贴此链接。</p>
    <label>组织分享链接<input ref={output} readOnly value={url} onFocus={event=>event.currentTarget.select()}/></label>
    <div className="shared-actions"><button type="button" className="btn btn-primary" onClick={async()=>{
     try{await navigator.clipboard.writeText(url);setCopied(true);}
     catch{output.current?.focus();output.current?.select();}
    }}><Copy size={15}/>{copied?'已复制':'复制链接'}</button></div>
   </section>}
 </main>;
}
