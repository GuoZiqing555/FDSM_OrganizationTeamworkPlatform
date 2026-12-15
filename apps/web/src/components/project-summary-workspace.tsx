'use client';
import {Region} from '@/components/region';
import {tenantPath,tenantFetch} from '@/lib/tenant-path';

import Link from '@/lib/tenant-navigation';
import {useEffect,useState} from 'react';
import {api} from '@/lib/api';
import {Shell,Empty} from '@/components/shell';
import {ProjectHeader} from '@/components/project-header';
import {downloadFile} from '@/components/selection';
import {mediaBlob,downloadProjectPoster} from '@/lib/project-poster';
import {taskHref} from '@/lib/workspace';
import {useSharedWorkspace} from '@/lib/shared-workspace';

function Photo({item,onError}:{item:any;onError:(message:string)=>void}){
 const shared=useSharedWorkspace();
 const [src,setSrc]=useState(''),[failed,setFailed]=useState(false);
 useEffect(()=>{let live=true,url='';
  const image=shared?.full?shared.operation<{src:string}>({kind:'media_preview',media_id:item.id}).then(row=>row.src):mediaBlob(item.id).then(blob=>{
   url=URL.createObjectURL(blob);if(!live)URL.revokeObjectURL(url);return url;
  });
  image.then(value=>{if(live)setSrc(value);}).catch(()=>{if(live)setFailed(true);});
  return()=>{live=false;if(url)URL.revokeObjectURL(url);};
 },[item.id,shared]);
 const task=shared?shared.href({event:item.event_id,task:item.task_id}):taskHref({id:item.task_id,event_id:item.event_id,project_id:item.project_id});
 const download=()=>{const name=item.entry_name.split('/').pop();return shared?.full?shared.exportFile('media_download',name,item.mime,item.id):downloadFile(`media/${item.id}/download`,name);};
 return <figure className="project-summary-photo">{src?<img src={src} alt={item.entry_name} loading="lazy"/>:<div className="project-summary-photo-placeholder">{failed?'预览暂不可用':'正在载入图片…'}</div>}<figcaption><Link href={task}>{item.event_name||'项目影像'} · {item.uploader_name}</Link> · <button onClick={()=>download().catch(e=>onError(e.message))}>下载原图</button></figcaption></figure>;
}
function Text({value}:{value:string}){
 return <>{value.split(/(https?:\/\/[^\s<>]+)/g).map((part,i)=>/^https?:\/\//.test(part)?<a key={i} href={tenantPath(part)} target="_blank" rel="noopener noreferrer">{part}</a>:part)}</>;
}
export function ProjectSummaryWorkspace({id}:{id:string}){
 const shared=useSharedWorkspace(),[data,setData]=useState<any>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 useEffect(()=>{(shared?shared.summary():api(`projects/${id}/summary`)).then(setData).catch(e=>setError(e.message));},[id,shared]);
 const publicationHref=(item:any)=>shared?shared.href({event:item.event_id,task:item.id}):taskHref(item);
 async function poster(){setBusy(true);setError('');try{await downloadProjectPoster(data,shared?.full?async id=>{
  const {src}=await shared.operation<{src:string}>({kind:'media_preview',media_id:id});
  return (await tenantFetch(src)).blob();
 }:undefined);}catch(e:any){setError(e.message);}finally{setBusy(false);}}
 const downloadPublication=(file:any)=>shared?.full?shared.downloadAsset(file.asset_id,file.version_id,file.title):downloadFile(`assets/${file.asset_id}/versions/${file.version_id}/download`,file.title);
 return <Shell title="活动总结" header="project">{error&&<p className="error-box" role="alert">{error}</p>}{!data?<Empty title={error?'无法打开活动总结':'正在汇集活动记录…'}/>:<>
  <ProjectHeader project={data.project} page="活动总结" onRenamed={project=>setData({...data,project})}/>
  <div className="project-view-toolbar"><h2>活动总结</h2><Region name="project.summary.actions" items={{
    poster:!shared?.publicView&&<button className="btn btn-primary" disabled={busy} onClick={()=>void poster()}>{busy?'正在生成海报…':'生成海报并下载'}</button>,
   }}/></div>
  <section className="project-summary-section"><h2>活动影像</h2>{data.photos.length?<div className="project-summary-photos">{data.photos.map((p:any)=><Photo key={p.id} item={p} onError={setError}/>)}</div>:<p className="project-summary-empty">{shared?'暂无共享照片。':'还没有活动照片。任务中上传的照片会自动汇集在这里。'}</p>}</section>
  {(['post','news'] as const).map(kind=><section className="project-summary-section" key={kind}><h2>{kind==='post'?'制作的推送':'通讯稿'}</h2>{data.publications.some((p:any)=>p.kind===kind)?<div className="project-summary-grid">{data.publications.filter((p:any)=>p.kind===kind).map((p:any)=><article className="project-summary-card" key={p.id}><h3><Link href={publicationHref(p)}>{p.title}</Link></h3>{p.texts.map((t:any,i:number)=><p key={i}><Text value={t.text}/></p>)}{p.files.map((f:any)=><button key={f.version_id} onClick={()=>downloadPublication(f).catch(e=>setError(e.message))}>{f.title}</button>)}{!p.texts.length&&!p.files.length&&<p>尚未添加内容</p>}</article>)}</div>:<p className="project-summary-empty">暂无{kind==='post'?'推送':'通讯稿'}记录。</p>}</section>)}
  <section className="project-summary-section"><h2>线下活动</h2>{data.project.events.length?<div className="project-summary-grid">{data.project.events.map((e:any)=><article className="project-summary-card" key={e.id}><h3><Link href={shared?shared.eventHref(e.id):`/events/${e.id}`}>{e.canonical_name||'名称待定'}</Link></h3><p>{e.time_spec?.date?.value||'日期待定'}{e.time_spec?.date?.certainty==='tentative'?'（暂定）':''} {e.time_spec?.time_of_day?.start||''}{e.time_spec?.time_of_day?.end?` — ${e.time_spec.time_of_day.end}`:''}</p>{e.location_spec?.value&&<p>{e.location_spec.value}</p>}</article>)}</div>:<p className="project-summary-empty">尚未添加线下活动。</p>}</section>
 </>}</Shell>;
}
