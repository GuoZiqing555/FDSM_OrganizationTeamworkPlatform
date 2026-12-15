'use client';
import {FilterToggle} from '@/components/phone/controls';
import {tenantLocalStorage,tenantFetch,tenantPath} from '@/lib/tenant-path';

import Link from '@/lib/tenant-navigation';
import {useEffect,useLayoutEffect,useMemo,useRef,useState,type CSSProperties} from 'react';
import {X,Maximize2,Download,ChevronLeft,ChevronRight} from 'lucide-react';
import {api} from '@/lib/api';
import {Shell,Empty} from '@/components/shell';
import {Pagination,useLocalPagination} from './pagination';
import {LibraryTabs} from '@/components/library-tabs';
import {downloadFile} from '@/components/selection';
import {useFeatures} from '@/lib/features';
import {semesterKey,semesterLabel,semesterRank,type Semester} from '@/lib/semesters';
import {activityTitle} from '@/lib/use-workspace-activities';
import {allowMovement,useRetainedSurface} from '@/lib/motion';
import {Region} from './region';

const empty={search:'',semester:'',event:'',project:'',person:'',from:'',to:''};
const mediaDay=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai'});
function useMediaImage(path:string|undefined){
 const [result,setResult]=useState<{path:string;url?:string;error?:boolean}>();
 useEffect(()=>{
  if(!path)return;
  const pending=new AbortController();
  let url='';
  const token=tenantLocalStorage.getItem('org_token');
  tenantFetch(path,{signal:pending.signal,headers:token?{Authorization:`Bearer ${token}`}:{}})
   .then(response=>{if(!response.ok)throw new Error('图片不可用');return response.blob();})
   .then(blob=>{if(!pending.signal.aborted){url=URL.createObjectURL(blob);setResult({path,url});}})
   .catch(()=>{if(!pending.signal.aborted)setResult({path,error:true});});
  return()=>{pending.abort();if(url)URL.revokeObjectURL(url);};
 },[path]);
 return result?.path===path?result:undefined;
}

function Preview({item,onOpen}:{item:any;onOpen:(item:any,trigger:HTMLButtonElement)=>void}){
 const trigger=useRef<HTMLButtonElement>(null);
 const [width,setWidth]=useState(0);
 const photo=String(item.mime||'').startsWith('image/');
 useEffect(()=>{
  const node=trigger.current;
  if(!node||!photo)return;
  const reveal=()=>setWidth(Math.ceil(node.clientWidth*Math.min(window.devicePixelRatio||1,2)));
  if(!('IntersectionObserver' in window)){reveal();return;}
  const observer=new IntersectionObserver(entries=>{
   if(entries.some(entry=>entry.isIntersecting)){reveal();observer.disconnect();}
  },{rootMargin:'180px'});
  observer.observe(node);
  return()=>observer.disconnect();
 },[photo]);
 const image=useMediaImage(photo&&width?`/api/media/${item.id}/thumbnail?width=${width}`:undefined);
 return <button ref={trigger} type="button" className="media-preview-button" onClick={event=>photo&&onOpen(item,event.currentTarget)} aria-label={`查看 ${item.entry_name}`}>
  {image?.url?<img src={image.url} alt={item.entry_name}/>:<div className="media-placeholder">{image?.error?'无法预览':photo?'图片预览':'设计文件'}</div>}
  <span className="media-preview-overlay"><Maximize2 size={17}/></span>
 </button>;
}

type MediaSelection={item:any;from:string};
function LightboxImage({item}:{item:any}){
 const image=useMediaImage(`/api/media/${item.id}/download`);
 return image?.url?<img className="media-lightbox-image" src={image.url} alt={item.entry_name}/>:
  <div className="media-lightbox-loading" role="status">{image?.error?'图片暂不可用':'加载中…'}</div>;
}
function MediaLightbox({selection,open,close,previous,next}:{selection:MediaSelection;open:boolean;close:()=>void;previous?:()=>void;next?:()=>void}){
 const {item,from}=selection;
 const dialog=useRef<HTMLDivElement>(null),closeButton=useRef<HTMLButtonElement>(null);
 const actions=useRef({close,previous,next});
 actions.current={close,previous,next};
 useEffect(()=>{
  if(!open)return;
  const restore=document.activeElement as HTMLElement|null;
  closeButton.current?.focus({preventScroll:true});
  const keydown=(event:KeyboardEvent)=>{
   const keys:Record<string,(()=>void)|undefined>={ArrowLeft:actions.current.previous,ArrowUp:actions.current.previous,
    ArrowRight:actions.current.next,ArrowDown:actions.current.next,Escape:actions.current.close};
   if(Object.hasOwn(keys,event.key)){event.preventDefault();event.stopPropagation();keys[event.key]?.();}
   if(event.key==='Tab'){
    const buttons=Array.from(dialog.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')??[]);
    const index=buttons.indexOf(document.activeElement as HTMLButtonElement);
    if(!buttons.length)return;
    event.preventDefault();
    const nextIndex=index<0?(event.shiftKey?buttons.length-1:0):(index+(event.shiftKey?-1:1)+buttons.length)%buttons.length;
    buttons[nextIndex].focus();
   }
  };
  document.addEventListener('keydown',keydown,true);
  return()=>{document.removeEventListener('keydown',keydown,true);if(restore?.isConnected)restore.focus({preventScroll:true});};
 },[open]);
 return <div ref={dialog} className="media-lightbox" role="dialog" aria-label={item.entry_name} aria-modal={open?true:undefined} aria-hidden={open?undefined:true} hidden={!open} inert={!open} onClick={close}>
  <button ref={closeButton} type="button" className="media-lightbox-close" onClick={event=>{event.stopPropagation();close();}} aria-label="关闭"><X size={22}/></button>
  <button type="button" className="media-lightbox-arrow previous" disabled={!previous} onClick={event=>{event.stopPropagation();previous?.();}} aria-label="上一张"><ChevronLeft size={26}/></button>
  <div className="media-lightbox-inner" style={{'--preview-from':from} as CSSProperties} onClick={event=>event.stopPropagation()}>
   <LightboxImage item={item}/><div><strong>{item.entry_name}</strong><span>{item.uploader_name||'未知人员'} · {item.project_name}{item.event_name?` · ${item.event_name}`:''}</span></div>
  </div>
  <button type="button" className="media-lightbox-arrow next" disabled={!next} onClick={event=>{event.stopPropagation();next?.();}} aria-label="下一张"><ChevronRight size={26}/></button>
 </div>;
}
export function MediaLibrary({imagesOnly=false}:{imagesOnly?:boolean}){

 const [items,setItems]=useState<any[]>([]),[people,setPeople]=useState<any[]>([]),[filters,setFilters]=useState({...empty}),[error,setError]=useState(''),[lightbox,setLightbox]=useState<MediaSelection|null>(null);
 const {ready,flags}=useFeatures();
 const flat=flags.workspace_mode==='two_level';
 const visibleLightbox=useRetainedSurface(lightbox,ready&&flags.animations,'--motion-dialog-exit');
 function openLightbox(item:any,trigger:HTMLButtonElement){
  let from='0 8px';
  if(allowMovement()&&document.documentElement.dataset.motionInput==='pointer'){
   const bounds=trigger.getBoundingClientRect();
   const x=Math.max(-22,Math.min(22,(bounds.left+bounds.width/2-window.innerWidth/2)*.08));
   const y=Math.max(-18,Math.min(18,(bounds.top+bounds.height/2-window.innerHeight/2)*.08));
   from=`${x}px ${y}px`;
  }
  setLightbox({item,from});
 }
 const kind=imagesOnly?'photography':'design';
 const [projectOptions,setProjectOptions]=useState<any[]>([]);
 useEffect(()=>{if(!ready||flat)return;let alive=true;api<any[]>('projects').then(rows=>{if(alive)setProjectOptions(rows);}).catch(e=>{if(alive)setError(e.message);});return()=>{alive=false;};},[ready,flat]);
 useEffect(()=>{api<any[]>('directory').then(setPeople).catch(e=>setError(e.message));},[]);
 const query=new URLSearchParams({kind}).toString();
 useEffect(()=>{
  const request=new AbortController();
  setItems([]);
  const timer=setTimeout(()=>{void api<any[]>(`media?${query}`,{signal:request.signal})
   .then(rows=>{if(!request.signal.aborted){setItems(rows);setError('');}})
   .catch(e=>{if(!request.signal.aborted)setError(e.message);});},150);
  return()=>{request.abort();clearTimeout(timer);};
 },[query]);
 const projects=useMemo(()=>[...new Map([...projectOptions.map(p=>[p.id,{id:p.id,name:p.name}] as [string,any]),...items.filter(i=>i.project_id).map(i=>[i.project_id,{id:i.project_id,name:i.project_name}] as [string,any])]).values()], [items,projectOptions]);
 const photoRows=useMemo(()=>imagesOnly?items.filter(i=>i.mime?.startsWith('image/')):[],[items,imagesOnly]);
 const semesters=useMemo(()=>[...new Map<string,Semester>(photoRows.filter(i=>i.semester_year&&i.semester_season)
  .map(i=>[semesterKey(i),{semester_year:i.semester_year,semester_season:i.semester_season}])).values()]
  .sort((a,b)=>semesterRank(b)-semesterRank(a)),[photoRows]);
 const termRows=useMemo(()=>imagesOnly?photoRows.filter(i=>!filters.semester||semesterKey(i)===filters.semester):items,[photoRows,items,imagesOnly,filters.semester]);
 const activities=useMemo(()=>[...new Map(termRows.filter(i=>i.event_id).map(i=>[i.event_id,{
  id:i.event_id,name:activityTitle(i.project_name,i.event_name||'名称待定')
 }])).values()].sort((a,b)=>a.name.localeCompare(b.name,'zh-CN')),[termRows]);
 const visible=useMemo(()=>{
  const search=filters.search.trim().toLocaleLowerCase();
  return termRows.filter(i=>{
   if(ready&&flat&&filters.event&&i.event_id!==filters.event||ready&&!flat&&filters.project&&i.project_id!==filters.project||filters.person&&i.uploader_id!==filters.person)return false;
   if(search&&!`${i.entry_name} ${i.project_name||''} ${i.event_name||''} ${i.task_name||''}`.toLocaleLowerCase().includes(search))return false;
   if(!filters.from&&!filters.to)return true;
   const day=mediaDay.format(new Date(i.created_at));
   return (!filters.from||day>=filters.from)&&(!filters.to||day<=filters.to);
  });
 },[filters,ready,flat,termRows]);
 const [gallery,setGallery]=useState<HTMLDivElement|null>(null);
 const [columns,setColumns]=useState(1);
 useLayoutEffect(()=>{
  if(!imagesOnly||!gallery)return;
  const measure=()=>{
   const tracks=getComputedStyle(gallery).gridTemplateColumns.trim();
   setColumns(tracks&&tracks!=='none'?tracks.split(/\s+/).length:1);
  };
  measure();
  const observer=new ResizeObserver(measure);
  observer.observe(gallery);
  return()=>observer.disconnect();
 },[gallery,imagesOnly]);
 const pageSize=imagesOnly?columns*Math.max(1,Math.round(24/columns)):24;
 const paging=useLocalPagination(visible,JSON.stringify(filters),pageSize);
 const setFilter=(key:keyof typeof empty,value:string)=>setFilters(f=>({...f,[key]:value,...(key==='semester'?{event:''}:{})}));
 const photos=visible.filter(item=>item.mime?.startsWith('image/'));
 const photoIndex=photos.findIndex(item=>item.id===lightbox?.item.id);
 const step=(offset:number)=>setLightbox(current=>{
  if(!current)return current;
  const index=photos.findIndex(item=>item.id===current.item.id);
  return index>=0&&photos[index+offset]?{item:photos[index+offset],from:'0 0'}:current;
 });
 return <Shell title={imagesOnly?'图片库':'作品库'}><LibraryTabs/>{error&&<p className="error-box">{error}</p>}<div className="library-filters media-filters" data-filter-panel><FilterToggle values={[...Object.entries(filters).filter(([k])=>k!=="search").map(([,v])=>v)]}/><label data-filter-search>搜索名称<input type="search" placeholder="文件、项目或活动名称" value={filters.search} onChange={e=>setFilter('search',e.target.value)}/></label>{imagesOnly&&<>
   <label>学期<select value={filters.semester} onChange={e=>setFilter('semester',e.target.value)}><option value="">全部学期</option>{semesters.map(term=><option key={semesterKey(term)} value={semesterKey(term)}>{semesterLabel(term)}</option>)}</select></label>
  </>}{ready&&flat&&<label>所属活动<select value={filters.event} onChange={e=>setFilter('event',e.target.value)}><option value="">全部活动</option>{activities.map(activity=><option key={activity.id} value={activity.id}>{activity.name}</option>)}</select></label>}{ready&&!flat&&<label>所属项目<select value={filters.project} onChange={e=>setFilter('project',e.target.value)}><option value="">全部</option>{projects.map((p:any)=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}<label>上传人<select value={filters.person} onChange={e=>setFilter('person',e.target.value)}><option value="">全部</option>{people.map(p=><option key={p.id} value={p.id}>{p.display_name}</option>)}</select></label><label>上传时间从<input type="date" value={filters.from} onChange={e=>setFilter('from',e.target.value)}/></label><label>至<input type="date" value={filters.to} onChange={e=>setFilter('to',e.target.value)}/></label><button type="button" className="btn btn-quiet" onClick={()=>setFilters({...empty})}>清除筛选</button></div><div className="media-library-toolbar"><strong>{visible.length} 项</strong><span>{imagesOnly?'摄影作品':'平面设计资料'} · 点击图片可放大查看</span></div>{!visible.length?<Empty title="暂无符合条件的内容"/>:<div ref={setGallery} className="gallery-grid gallery-grid-modern">{paging.items.map(i=><article className="gallery-card-modern" key={i.id}><Preview item={i} onOpen={openLightbox}/><div className="gallery-card-copy"><div className="gallery-card-title"><h4 title={i.entry_name}>{i.entry_name}</h4><Region name="media.actions" items={{
 download:i.external_url?<a className="icon-button" title="打开链接" href={tenantPath(i.external_url)} target="_blank" rel="noreferrer"><Download size={15}/></a>:<button type="button" className="icon-button" title="下载" onClick={()=>downloadFile(`media/${i.id}/download`,i.entry_name.split('/').pop()).catch(e=>setError(e.message))}><Download size={15}/></button>,
 }}/></div><p>{i.uploader_name||'未知人员'} · {new Date(i.created_at).toLocaleDateString('zh-CN')}</p><Link href={`${i.event_id?`/events/${i.event_id}`:`/projects/${i.project_id}`}?task=${i.task_id}`}>{i.project_name}{i.event_name?` · ${i.event_name}`:''}</Link></div></article>)}</div>}<Pagination page={paging.page} onChange={paging.setPage} total={paging.total} pageSize={paging.pageSize}/>{visibleLightbox&&<MediaLightbox selection={visibleLightbox} open={!!lightbox} close={()=>setLightbox(null)} previous={photoIndex>0?()=>step(-1):undefined} next={photoIndex>=0&&photoIndex+1<photos.length?()=>step(1):undefined}/>}</Shell>;
}
