'use client';
import {tenantLocalStorage,tenantFetch,tenantPath} from '@/lib/tenant-path';


import {useEffect,useRef,useState,type CSSProperties} from 'react';
import {ArrowDown,ArrowLeft,ArrowRight,ArrowUp,FileText,MapPin} from 'lucide-react';
import {materialLabels,showcaseKey,type ShowcaseContent,type ShowcaseEvent,type ShowcaseMaterial} from '@/lib/organization-showcase';
import {activityTitle} from '@/lib/use-workspace-activities';
import {posterPalette,readPosterColors,type ColorSample} from '@/lib/showcase-color';
import {api} from '@/lib/api';
import {useFeatures} from '@/lib/features';
import {reducedMotionQuery} from '@/lib/motion';
import {Overlay} from './workspace-ui';
import '@/app/organization-showcase.css';

function ShowcaseImage({item,authenticated,lazy=true,onLoad}:{item:ShowcaseMaterial;authenticated?:boolean;lazy?:boolean;onLoad?:(image:HTMLImageElement)=>void}){
 const [preview,setPreview]=useState(''),[error,setError]=useState(false);
 useEffect(()=>{
  if(!authenticated||!item.image_url)return;
  const controller=new AbortController(),token=tenantLocalStorage.getItem('org_token');
  let objectUrl='';
  void tenantFetch(item.image_url,{headers:token?{Authorization:'Bearer '+token}:{},signal:controller.signal,cache:'no-store'})
   .then(result=>{if(!result.ok)throw new Error();return result.blob();})
   .then(blob=>{if(!controller.signal.aborted){objectUrl=URL.createObjectURL(blob);setPreview(objectUrl);}})
   .catch(()=>{if(!controller.signal.aborted)setError(true);});
  return()=>{controller.abort();if(objectUrl)URL.revokeObjectURL(objectUrl);};
 },[authenticated,item.image_url]);
 const src=authenticated?preview:item.image_url;
 if(error)return <span className="poster-photo-status" role="status">图片暂不可用</span>;
 return src?<img src={src} loading={lazy?'lazy':'eager'} alt={item.title} onLoad={event=>onLoad?.(event.currentTarget)} onError={()=>setError(true)}/>:
  <span className="poster-photo-status" role="status">正在读取图片…</span>;
}

function readableDate(value:string){
 const [year,month,day]=value.split('-');
 return [year,Number(month),Number(day)].join('.');
}
const sizes=(value:string,minimum:number)=>Math.max(minimum,Array.from(value).reduce((width,char)=>width+(/[\x00-\x7f]/.test(char)?.58:1),0));

function ActivityDetail({event,materials,open,authenticated}:{event:ShowcaseEvent;materials:ShowcaseMaterial[];open:(item:ShowcaseMaterial)=>void;authenticated?:boolean}){
 const photos=materials.filter(item=>item.kind==='photo'&&item.image_url);
 const illustrations=materials.filter(item=>item.kind!=='photo'&&item.image_url);
 const stories=materials.filter(item=>item.body);
 return <article className="poster-activity-detail" id={'activity-'+event.id} data-poster-enter>
  <header>
   <h3>{event.name}</h3>
   {(event.date||event.location||event.department)&&<div className="poster-activity-meta">
    {event.date&&<time dateTime={event.date}>{readableDate(event.date)}</time>}
    {event.location&&<span><MapPin size={15}/>{event.location}</span>}
    {event.department&&<span>{event.department}</span>}
   </div>}
  </header>
  {event.intro&&<p className="poster-intro">{event.intro}</p>}
  {photos.length>0&&<div className="poster-photo-section">
   <div className="poster-photos" data-count={Math.min(photos.length,4)}>
    {photos.slice(0,4).map(item=><button key={item.id} type="button" aria-label={`放大照片 ${item.title}`} onClick={()=>open(item)}>
     <ShowcaseImage item={item} authenticated={authenticated}/>
    </button>)}
   </div>
   {photos.length>4&&<button className="poster-text-action" type="button" onClick={()=>open(photos[0])}>浏览全部 {photos.length} 张照片<ArrowRight size={16}/></button>}
  </div>}
  {illustrations.length>0&&<ul className="poster-illustrations" aria-label="宣传图">{illustrations.map(item=><li key={item.id}>
   <button type="button" aria-label={`放大宣传图 ${item.title}`} onClick={()=>open(item)}>
    <span className="poster-illustration-frame"><ShowcaseImage item={item} authenticated={authenticated}/></span>
    <span className="poster-illustration-caption"><strong>{item.title}</strong><small>{materialLabels[item.kind]}</small></span>
   </button>
  </li>)}</ul>}
  {stories.length>0&&<ul className="poster-material-list">{stories.map(item=><li key={item.id}>
   <FileText size={18} aria-hidden="true"/>
   <div><strong>{item.title}</strong><small>{materialLabels[item.kind]}</small></div>
   <button className="poster-text-action" type="button" onClick={()=>open(item)}>阅读<ArrowRight size={16}/></button>
  </li>)}</ul>}
 </article>;
}

export function OrganizationShowcaseView({content,authenticated=false}:{content:ShowcaseContent;authenticated?:boolean}){
 const [department,setDepartment]=useState(''),[active,setActive]=useState(''),[opened,setOpened]=useState<ShowcaseMaterial|null>(null);
 const [logoColors,setLogoColors]=useState<ColorSample[]>(),[photoColors,setPhotoColors]=useState<ColorSample[]>();
 const page=useRef<HTMLDivElement>(null);
 const revealed=useRef(new WeakSet<Element>());
 const {flags,ready}=useFeatures();
 const images=content.materials.filter(item=>item.image_url);
 const cover=(content.cover&&images.find(item=>showcaseKey(item)===showcaseKey(content.cover!)))||images.find(item=>item.kind==='photo')||images[0];
 const coverEvent=content.events.find(event=>event.id===cover?.event_id);
 const departments=new Set(content.events.flatMap(event=>event.department?[event.department]:[]));
 const visible=content.events.filter(event=>!department||event.department===department);
 const selected=visible.find(event=>event.id===active)||visible.find(event=>event.id===coverEvent?.id)||visible[0];
 const photosInEvent=opened?images.filter(photo=>photo.event_id===opened.event_id&&
  (opened.kind==='photo'?photo.kind==='photo':photo.kind!=='photo')):[];
 const photoIndex=opened?photosInEvent.findIndex(photo=>showcaseKey(photo)===showcaseKey(opened)):-1;
 const sections=[
  ...(content.description?[{id:'poster-about',label:'组织介绍'}]:[]),
  ...(content.departments.length?[{id:'poster-departments',label:'部门介绍'}]:[]),
  ...(content.events.length?[{id:'poster-activities',label:'特色活动'}]:[]),
 ];
 const destination=sections.at(-1);
 const guide=sections.filter(section=>section.id!=='poster-about').map(section=>section.label);
 const lead=content.brand.name+'的'+(guide.length?guide.join('与'):'组织介绍');
 const theme={...posterPalette(logoColors,photoColors),'--poster-title-units':sizes(content.title,6)} as CSSProperties;

 useEffect(()=>{
  const surface=page.current;
  if(!surface||!ready||!flags.animations||typeof IntersectionObserver==='undefined')return;
  const preference=window.matchMedia(reducedMotionQuery);
  const playing=new Set<HTMLElement>();
  const clear=(element:HTMLElement)=>{playing.delete(element);delete element.dataset.posterVisible;};
  const end=(event:AnimationEvent)=>{if(event.animationName==='poster-enter'&&playing.has(event.target as HTMLElement))clear(event.target as HTMLElement);};
  const observer=new IntersectionObserver(records=>{
   for(const entry of records){
    if(!entry.isIntersecting)continue;
    observer.unobserve(entry.target);
    revealed.current.add(entry.target);
    if(preference.matches)continue;
    const element=entry.target as HTMLElement;
    playing.add(element);
    element.dataset.posterVisible='true';
   }
  },{threshold:.08});
  const observe=()=>{
   observer.disconnect();
   if(preference.matches){playing.forEach(clear);return;}
   surface.querySelectorAll('[data-poster-enter]').forEach(element=>{
    if(revealed.current.has(element))return;
    // Content already visible when settings arrive stays readable, without a belated entrance.
    if(element.getBoundingClientRect().top<window.innerHeight)revealed.current.add(element);
    else observer.observe(element);
   });
  };
  surface.addEventListener('animationend',end);
  surface.addEventListener('animationcancel',end);
  preference.addEventListener('change',observe);
  observe();
  return()=>{
   observer.disconnect();
   playing.forEach(clear);
   surface.removeEventListener('animationend',end);
   surface.removeEventListener('animationcancel',end);
   preference.removeEventListener('change',observe);
  };
 },[content,ready,flags.animations]);

 function movePhoto(direction:number){
  if(photoIndex>=0&&photosInEvent.length>1)setOpened(photosInEvent[(photoIndex+direction+photosInEvent.length)%photosInEvent.length]);
 }
 function chooseDepartment(name:string){
  setDepartment(name);setActive('');
 }

 return <div className="poster-site" ref={page} style={theme}>
  <header className="poster-masthead">
   <a href="#poster-top" className="poster-brand">
    {content.brand.logo_url&&<img src={content.brand.logo_url} alt="" onLoad={event=>setLogoColors(readPosterColors(event.currentTarget))}/>}
    {content.brand.name}
   </a>
   <nav aria-label="宣传页目录">{sections.map(section=><a key={section.id} href={tenantPath('#'+section.id)}>{section.label}</a>)}</nav>
  </header>
  <section className="poster-cover" id="poster-top" aria-label="海报封面">
   <div className="poster-cover-copy" data-motion-entry="page">
    <h1>{content.title}</h1>
    <p>{lead}</p>
   </div>
   {sections.length>0&&<div className="poster-folders">
    <nav className="poster-folder-tabs" aria-label="海报内容">
     {sections.map(section=><a key={section.id} href={tenantPath('#'+section.id)}>{section.label}</a>)}
    </nav>
    <div className="poster-folder-body" data-cover-photo={!!cover}>
     <div className="poster-folder-caption">
      {coverEvent?<span>{activityTitle(coverEvent.project_name,coverEvent.name)}</span>:selected?<span>{activityTitle(selected.project_name,selected.name)}</span>:null}
      {destination&&<a className="poster-cover-action" href={tenantPath('#'+destination.id)}>浏览{destination.label}<ArrowDown size={17}/></a>}
     </div>
     {cover&&<button type="button" className="poster-cover-image" data-illustration={cover.kind!=='photo'} aria-label={`放大封面${cover.kind==='photo'?'照片':'宣传图'} ${cover.title}`} onClick={()=>setOpened(cover)}>
      <ShowcaseImage item={cover} authenticated={authenticated} lazy={false} onLoad={image=>setPhotoColors(readPosterColors(image))}/>
     </button>}
    </div>
   </div>}
  </section>
  {content.description&&<section className="poster-about" id="poster-about" data-poster-enter>
   <h2>组织介绍</h2>
   <p className="poster-intro">{content.description}</p>
  </section>}
  {content.departments.length>0&&<section id="poster-departments" className="poster-departments">
   <h2 data-poster-enter>部门介绍</h2>
   <ul className="poster-department-list" data-count={content.departments.length}>{content.departments.map((item,index)=><li key={item.id} data-poster-enter={index<3?true:undefined}>
    <h3>{item.name}</h3>
    {item.intro&&<p className="poster-intro">{item.intro}</p>}
    {departments.has(item.name)&&<a className="poster-text-action" href="#poster-activities" onClick={()=>chooseDepartment(item.name)}>浏览部门活动<ArrowRight size={16}/></a>}
   </li>)}</ul>
  </section>}
  {content.events.length>0&&<section className="poster-activities" id="poster-activities">
   <div className="poster-activity-heading" data-poster-enter>
    <h2>特色活动</h2>
    {(departments.size>1||department)&&<label className="poster-activity-filter">按部门浏览
     <select value={department} onChange={event=>chooseDepartment(event.target.value)}>
      <option value="">全部部门</option>{[...departments].map(name=><option key={name}>{name}</option>)}
     </select>
    </label>}
   </div>
   <div className="poster-activity-spread" data-index={visible.length>1}>
    {visible.length>1&&<nav className="poster-activity-index" aria-label="活动目录">
     {visible.map(item=><button key={item.id} type="button" aria-pressed={item.id===selected?.id} onClick={()=>setActive(item.id)}>
      <span><strong>{item.name}</strong>{item.project_name!==item.name&&<small>{item.project_name}</small>}</span><ArrowRight size={16} aria-hidden="true"/>
     </button>)}
    </nav>}
    {selected&&<ActivityDetail key={selected.id} event={selected} materials={content.materials.filter(item=>item.event_id===selected.id)} open={setOpened} authenticated={authenticated}/>}
   </div>
  </section>}
  <footer className="poster-footer" data-poster-enter>
   <strong>{content.brand.name}</strong>
   <a className="poster-text-action" href="#poster-top">回到封面<ArrowUp size={16}/></a>
  </footer>
  {opened&&<Overlay title={opened.title} close={()=>setOpened(null)} wide className="showcase-lightbox">
   <div onKeyDown={event=>{if(event.key==='ArrowLeft')movePhoto(-1);if(event.key==='ArrowRight')movePhoto(1);}} tabIndex={0}>
    {opened.body?<div className="showcase-story">{opened.body}</div>:<div className="showcase-lightbox-figure">
     <ShowcaseImage key={showcaseKey(opened)} item={opened} authenticated={authenticated} lazy={false}/>
    </div>}
    <footer>
     {photoIndex>=0&&photosInEvent.length>1&&<div className="showcase-photo-nav">
      <button type="button" className="icon-button" aria-label="上一张图片" onClick={()=>movePhoto(-1)}><ArrowLeft size={18}/></button>
      <span>{photoIndex+1} / {photosInEvent.length}</span>
      <button type="button" className="icon-button" aria-label="下一张图片" onClick={()=>movePhoto(1)}><ArrowRight size={18}/></button>
     </div>}
    </footer>
   </div>
  </Overlay>}
 </div>;
}

export function ShowcasePublicationView({token}:{token:string}){
 const [content,setContent]=useState<ShowcaseContent>(),[error,setError]=useState('');
 useEffect(()=>{
  if(!/^[a-f0-9]{48}$/.test(token)){setError('宣传页链接无效');return;}
  const controller=new AbortController();
  void api<ShowcaseContent>(`public/showcase/${token}`,{signal:controller.signal}).then(data=>{
   if(!controller.signal.aborted)setContent(data);
  }).catch(problem=>{if(!controller.signal.aborted)setError(problem.message);});
  return()=>controller.abort();
 },[token]);
 return <main className="showcase-public">{content?<OrganizationShowcaseView key={token} content={content} authenticated={content.requires_sign_in}/>:<p className="showcase-public-message" role={error?'alert':'status'}>{error||'正在打开宣传页…'}</p>}</main>;
}
