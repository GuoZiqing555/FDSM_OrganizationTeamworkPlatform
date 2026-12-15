'use client';
import {browserId} from '@/lib/browser-id';

import {tenantLocalStorage,tenantPath} from '@/lib/tenant-path';

import React from 'react';
import { UploadCloud, X, Pause, Play, Ban } from 'lucide-react';
import {useFeatures} from '@/lib/features';
import {useMotionSurface} from '@/lib/motion';

import {showcaseMaterialsUpdated} from '@/lib/organization-showcase';

type UploadStatus = 'queued'|'uploading'|'processing'|'paused'|'completed'|'cancelled'|'failed';
type Transport=(loaded:(value:number)=>void,signal:AbortSignal)=>Promise<unknown>;
type Input = {file:File;endpoint:string;fields?:Record<string,string>;onDone?:()=>void|Promise<void>;transport?:Transport};
type Item = {id:string;name:string;endpoint:string;form?:FormData;token:string;status:UploadStatus;loaded:number;total:number;speed:number;error?:string;warning?:string;xhr?:XMLHttpRequest;
 controller?:AbortController;transport?:Transport;onDone?:Input['onDone']};
const QueueContext=React.createContext<{enqueue:(input:Input)=>string}|null>(null);
const pending=(item:Item)=>['queued','uploading','processing','paused'].includes(item.status);
const labels:Partial<Record<UploadStatus,string>>={completed:'已完成',failed:'失败',cancelled:'已取消',paused:'已暂停',queued:'排队中',processing:'正在保存'};

export function UploadQueueProvider({children}:{children:React.ReactNode}) {
 const [items,setItems]=React.useState<Item[]>([]),[authenticated,setAuthenticated]=React.useState(false);
 const {ready,flags}=useFeatures();
 const {open,showPanel,setOpen}=useMotionSurface(false,ready&&flags.animations,'--motion-popover-exit');
 const rows=React.useRef<Item[]>([]);
 // Network operations belong to event handlers, never React state updaters.
 const commit=React.useCallback((next:Item[])=>{rows.current=next;setItems(next);},[]);
 const update=React.useCallback((id:string,patch:Partial<Item>)=>commit(rows.current.map(row=>row.id===id?{...row,...patch}:row)),[commit]);
 React.useEffect(()=>{
  const auth=()=>{
   const token=tenantLocalStorage.getItem('org_token')||'';setAuthenticated(Boolean(token));
   const old=rows.current;
   if(old.some(row=>row.token!==token)){
    commit(old.filter(row=>row.token===token));
    old.filter(row=>pending(row)&&row.token!==token).forEach(row=>{row.xhr?.abort();row.controller?.abort();});
   }
  };
  const leaving=(e:BeforeUnloadEvent)=>{if(rows.current.some(pending)){e.preventDefault();e.returnValue='';}};
  auth();window.addEventListener('storage',auth);window.addEventListener('beforeunload',leaving);
  return()=>{window.removeEventListener('storage',auth);window.removeEventListener('beforeunload',leaving);};
 },[commit]);
 const start=React.useCallback((id:string)=>{
  const row=rows.current.find(item=>item.id===id);if(!row||(!row.form&&!row.transport)||row.status!=='queued')return;
  const release={form:undefined,onDone:undefined,xhr:undefined,transport:undefined,controller:undefined,speed:0};
  if(row.token!==(tenantLocalStorage.getItem('org_token')||'')){update(id,{...release,status:'cancelled'});return;}
  const complete=(warning?:string)=>{
   const total=rows.current.find(item=>item.id===id)?.total||row.total;
   update(id,{...release,status:'completed',loaded:total,warning});
   window.dispatchEvent(new Event(showcaseMaterialsUpdated));
   Promise.resolve().then(()=>row.onDone?.()).catch(()=>update(id,{warning:'文件已上传，请刷新页面查看最新记录'}));
  };
  if(row.transport){
   const controller=new AbortController(),current=()=>rows.current.find(item=>item.id===id)?.controller===controller;
   let previous={at:Date.now(),loaded:0};
   update(id,{status:'uploading',loaded:0,speed:0,controller,error:undefined});
   void row.transport(loaded=>{
    if(!current())return;
    const now=Date.now(),speed=Math.max(0,(loaded-previous.loaded)*1000/Math.max(1,now-previous.at));
    previous={at:now,loaded};update(id,{loaded,speed,status:loaded>=row.total?'processing':'uploading'});
   },controller.signal).then(()=>{if(current())complete();}).catch(error=>{
    if(current())update(id,{...release,status:'failed',error:error.message||'跨组织上传失败'});
   });
   return;
  }
  const xhr=new XMLHttpRequest();let previous={at:Date.now(),loaded:0};
  const current=()=>rows.current.find(item=>item.id===id)?.xhr===xhr;
  update(id,{status:'uploading',xhr,loaded:0,speed:0,error:undefined});
  xhr.upload.onprogress=e=>{
   if(!current())return;const now=Date.now();const speed=Math.max(0,(e.loaded-previous.loaded)*1000/Math.max(1,now-previous.at));previous={at:now,loaded:e.loaded};
   update(id,{loaded:e.loaded,total:e.lengthComputable?e.total:row.total,speed,status:e.lengthComputable&&e.loaded>=e.total?'processing':'uploading'});
  };
  xhr.upload.onload=()=>{if(current())update(id,{status:'processing',speed:0});};
  xhr.onload=()=>{
   if(!current())return;let result:any={};try{result=JSON.parse(xhr.responseText);}catch{}
   if(xhr.status>=200&&xhr.status<300)complete(result.gallery_warning);
   else update(id,{...release,status:'failed',error:typeof result.message==='string'?result.message:'上传失败 ('+xhr.status+')'});
  };
  xhr.onerror=()=>{if(current())update(id,{...release,status:'failed',error:'网络中断，请先检查上传历史，确认未保存后再上传'});};
  try{xhr.open('POST',tenantPath('/api/'+row.endpoint.replace(/^\//,'')));if(row.token)xhr.setRequestHeader('Authorization','Bearer '+row.token);xhr.send(row.form);}
  catch{if(current())update(id,{...release,status:'failed',error:'无法发起上传，请重新选择文件'});}
 },[update]);
 // Limit concurrency; reading the ref also makes StrictMode effect replay safe.
 React.useEffect(()=>{
  const free=2-rows.current.filter(row=>['uploading','processing'].includes(row.status)).length;
  rows.current.filter(row=>row.status==='queued').slice(0,Math.max(0,free)).forEach(row=>start(row.id));
 },[items,start]);
 const enqueue=React.useCallback(({file,endpoint,fields,onDone,transport}:Input)=>{
  if(file.size===0||file.size>2*1024**3)throw new Error('请选择非空且不超过 2 GB 的文件');
  const id=browserId(),form=transport?undefined:new FormData();form?.append('file',file);Object.entries(fields||{}).forEach(([k,v])=>form?.append(k,v));
  const previous=rows.current.some(pending)?rows.current:[];
  commit([...previous,{id,name:file.name,endpoint,form,transport,status:'queued',loaded:0,total:file.size,speed:0,onDone,token:tenantLocalStorage.getItem('org_token')||''}]);setOpen(true);return id;
 },[commit,setOpen]);
 const control=(id:string,action:'pause'|'resume'|'cancel')=>{
  const item=rows.current.find(row=>row.id===id);if(!item||item.status==='processing'||!pending(item))return;
  if(action==='resume'){if(item.status==='paused')update(id,{status:'queued',loaded:0,speed:0});return;}
  update(id,{status:action==='pause'?'paused':'cancelled',xhr:undefined,controller:undefined,speed:0,
   ...(action==='cancel'?{form:undefined,transport:undefined,onDone:undefined}:{})});item.xhr?.abort();item.controller?.abort();
 };
 const active=items.filter(pending).length;
 const issues=active===0?items.filter(item=>item.error||item.warning):[];
 return <QueueContext.Provider value={{enqueue}}>{children}{authenticated&&active>0&&<div className="upload-queue-anchor">
  <button type="button" className="upload-queue-trigger" onClick={()=>setOpen(v=>!v)} aria-label="上传队列" aria-expanded={open}><UploadCloud size={17}/><b>{active}</b></button>
  {showPanel&&<section className="upload-queue-panel" hidden={!open} inert={!open}><header><strong>上传队列</strong><button type="button" className="icon-button" aria-label="收起上传队列" onClick={()=>setOpen(false)}><X size={16}/></button></header>
   {items.slice().reverse().map(item=>{
    const percent=item.total?Math.min(100,Math.round(item.loaded/item.total*100)):0;
    return <div className="upload-queue-item" key={item.id}><div className="upload-queue-row"><span title={item.name}>{item.name}</span><small>{labels[item.status]||percent+'%'}</small></div>
     <div className="upload-queue-progress"><i style={{'--upload-fill':percent+'%'} as React.CSSProperties}/></div>
     {item.status==='uploading'&&<small className="muted">{formatSpeed(item.speed)}</small>}
     {item.status==='paused'&&<small className="muted">继续时会从头传输此文件</small>}
     {item.error&&<small className="error-text">{item.error}</small>}{item.warning&&<small className="muted">{item.warning}</small>}
     <div className="upload-queue-actions">{item.status==='uploading'&&<button type="button" onClick={()=>control(item.id,'pause')}><Pause size={13}/>暂停</button>}{item.status==='paused'&&<button type="button" onClick={()=>control(item.id,'resume')}><Play size={13}/>继续</button>}{['queued','uploading','paused'].includes(item.status)&&<button type="button" onClick={()=>control(item.id,'cancel')}><Ban size={13}/>取消</button>}</div></div>;
   })}
   {items.some(item=>!pending(item))&&<button type="button" className="btn btn-quiet btn-small" onClick={()=>commit(rows.current.filter(pending))}>清理已结束记录</button>}
  </section>}
 </div>}
 {authenticated&&issues.length>0&&<aside className="upload-notice" role="alert">
  <div>{issues.map(item=><p key={item.id}><strong>{item.name}</strong><span>{item.error||item.warning}</span></p>)}</div>
  <button type="button" className="icon-button" aria-label="关闭上传提示" onClick={()=>commit(rows.current.filter(pending))}><X size={16}/></button>
 </aside>}
 </QueueContext.Provider>;
}
function formatSpeed(value:number){if(!value)return '准备中';if(value>1024*1024)return (value/1024/1024).toFixed(1)+' MB/s';return Math.max(1,Math.round(value/1024))+' KB/s';}
export function useUploadQueue(){const value=React.useContext(QueueContext);if(!value)throw new Error('useUploadQueue must be used inside UploadQueueProvider');return value;}
