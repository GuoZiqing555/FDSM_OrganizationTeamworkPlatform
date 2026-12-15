'use client';
import {tenantAbsolute} from '@/lib/tenant-path';

import {useEffect,useRef,useState,type FormEvent} from 'react';
import {createPortal} from 'react-dom';
import Link from '@/lib/tenant-navigation';
import {Copy,Globe,Building2} from 'lucide-react';
import {shareRequest,type ShareGrant} from '@/lib/organization-sharing';
import {useOrganizationBrand} from '@/lib/organization-brand';
import {Overlay} from './workspace-ui';
import '@/app/sharing/sharing.css';

type Scope={projectId:string;eventId?:string;name:string};
type ShareResult=ShareGrant&{code:string;public_path?:string;public_url?:string};
type Organization={id:string;name:string};
type EventShareLink={id:string;kind:'organization'|'public';path:string;url:string|null};
const eventShareOptions=[
 {kind:'organization',title:'组织分享链接',description:'对方组织授权的成员可管理共享内容，包括任务、流程和资料。',generate:'分享给别的组织'},
 {kind:'public',title:'公开链接',description:'持有链接即可查看。',generate:'创建公开链接'},
] as const;

function EventShareLinks({scope,close}:{scope:Scope;close:()=>void}){
 const [links,setLinks]=useState<EventShareLink[]>();
 const [busy,setBusy]=useState<EventShareLink['kind']>();
 const [error,setError]=useState('');
 const [copied,setCopied]=useState<string>();
 const [loading,setLoading]=useState(true);
 const {projectId,eventId}=scope;
 useEffect(()=>{
  const controller=new AbortController();
  void shareRequest<EventShareLink[]>({action:'event_links',project_id:projectId,event_id:eventId},controller.signal)
   .then(setLinks).catch(problem=>{if(!controller.signal.aborted)setError(problem.message);})
   .finally(()=>{if(!controller.signal.aborted)setLoading(false);});
  return()=>controller.abort();
 },[projectId,eventId]);
 async function change(kind:EventShareLink['kind'],previous?:EventShareLink){
  if(busy||previous&&!confirm('撤销后，此链接和通过它领取的入口会失效。确定撤销吗？'))return;
  setBusy(kind);setError('');setCopied(undefined);
  try{
   if(previous){
    await shareRequest({action:'revoke',grant:previous.id});
    setLinks(rows=>(rows||[]).filter(link=>link.id!==previous.id));
   }else{
    const next=await shareRequest<EventShareLink>({action:'create_event_link',project_id:projectId,event_id:eventId,kind});
    setLinks(rows=>[...(rows||[]).filter(link=>link.kind!==kind),next]);
   }
  }catch(problem){setError((problem as Error).message);}finally{setBusy(undefined);}
 }
 return <Overlay title={scope.eventId?'分享活动':'分享项目'} close={()=>{if(!busy)close();}}>
  <div className="shared-form">
   <strong className="share-object-name">{scope.name}</strong>
   {error&&<p className="error-box" role="alert">{error}</p>}
   {eventShareOptions.map(option=>{
    const link=links?.find(link=>link.kind===option.kind);
    const url=link?link.url||tenantAbsolute(link.path):'';
    const fieldId='share-event-link-'+option.kind;
    return <section className="event-share-option" key={option.kind} aria-label={option.title}>
     {link?<><label htmlFor={fieldId}>{option.title}<input id={fieldId} readOnly value={url} onFocus={event=>event.currentTarget.select()}/></label>
      <div className="shared-actions">
       <button type="button" className="btn btn-quiet danger-text" disabled={!!busy} onClick={()=>void change(option.kind,link)}>撤销链接</button>
       <button type="button" className="btn btn-primary" onClick={async()=>{
        try{await navigator.clipboard.writeText(url);setCopied(link.id);}
        catch{const input=document.getElementById(fieldId) as HTMLInputElement|null;input?.focus();input?.select();}
       }}><Copy size={15}/>{copied===link.id?'已复制':'复制链接'}</button>
      </div></>:
      <div className="event-share-choice">
       <p className="muted">{option.description}</p>
       <button type="button" className={`btn ${option.kind==='organization'?'btn-primary':'btn-quiet'}`} disabled={loading||!!busy}
        onClick={()=>void change(option.kind)}>{busy===option.kind?'生成中…':option.generate}</button>
      </div>}
    </section>;
   })}
   {!eventId&&<div className="shared-actions"><Link href="/sharing" className="btn btn-quiet" onClick={close}>管理共享</Link></div>}
  </div>
 </Overlay>;
}

export function ShareOffering({scope,projects,close,onCreated}:{scope?:Scope;projects?:Organization[];close:()=>void;onCreated?:()=>void}){
 const [mode,setMode]=useState<'organization'|'public'>('organization'),[organizations,setOrganizations]=useState<Organization[]>();
 const [result,setResult]=useState<ShareResult>(),[busy,setBusy]=useState(false),[error,setError]=useState(''),[copied,setCopied]=useState(false);
 const output=useRef<HTMLInputElement>(null);
 useEffect(()=>{
  const controller=new AbortController();
  void shareRequest<Organization[]>({action:'organizations'},controller.signal).then(setOrganizations)
   .catch(problem=>{if(!controller.signal.aborted)setError(problem.message);});
  return()=>controller.abort();
 },[]);
 const value=result?.public_path?result.public_url||tenantAbsolute(result.public_path):result?.code;
 async function submit(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  if(busy)return;
  const form=new FormData(event.currentTarget);
  setBusy(true);setError('');
  try{
   const created=await shareRequest<ShareResult>({
    action:'offer',mode,project_id:scope?.projectId||form.get('project'),event_id:scope?.eventId,
    guest:form.get('guest'),access:mode==='public'?'view':'edit',full_access:mode==='organization',days:Number(form.get('days')),show_text:form.has('show_text'),
   });
   setResult(created);onCreated?.();
  }catch(problem){setError((problem as Error).message);}finally{setBusy(false);}
 }
 return <Overlay title={scope?.eventId?'分享活动':'分享项目'} close={()=>{if(!busy)close();}}>
  {result?<div className="shared-form">
   <label>{result.public_path?'公开链接':'组织分享码'}<input readOnly value={value} ref={output} onFocus={event=>event.currentTarget.select()}/></label>
   <p className="muted">{result.public_path?'持有链接的人可以查看。其他组织也可在工作台领取只读入口。':'请把分享码交给对方管理员，在工作台新建时领取。'}</p>
   <div className="shared-actions">
    <Link href="/sharing" className="btn btn-quiet" onClick={close}>管理共享</Link>
    <button className="btn btn-primary" onClick={async()=>{
     if(!value)return;
     try{await navigator.clipboard.writeText(value);setCopied(true);}
     catch{output.current?.select();}
    }}><Copy size={15}/>{copied?'已复制':result.public_path?'复制链接':'复制分享码'}</button>
   </div>
  </div>:<form className="shared-form" onSubmit={submit}>
   {scope?<strong className="share-object-name">{scope.name}</strong>:<label>项目<select name="project" required><option value="">请选择项目</option>{projects?.map(project=><option key={project.id} value={project.id}>{project.name}</option>)}</select></label>}
   <div className="share-modes" aria-label="分享方式">
    <button type="button" aria-pressed={mode==='organization'} onClick={()=>{setMode('organization');setError('');}}><Building2 size={17}/>分享给别的组织</button>
    <button type="button" aria-pressed={mode==='public'} onClick={()=>{setMode('public');setError('');}}><Globe size={17}/>创建公开链接</button>
   </div>
   {mode==='organization'?<div className="project-term-fields">
    <label>接收组织<select name="guest" required><option value="">{organizations?'选择组织':'正在读取组织…'}</option>{organizations?.map(org=><option key={org.id} value={org.id}>{org.name}</option>)}</select></label>
    <p className="muted">获授权成员可以管理共享范围内的内容。</p>
   </div>:<p className="muted">公开链接无需登录，访问权限为只读。</p>}
   <label className="shared-check"><input name="show_text" type="checkbox"/>包含非保密任务的文字说明</label>
   <label>有效期（天）<input name="days" type="number" defaultValue={30} min={1} max={365} required/></label>
   {error&&<p role="alert" className="error-box">{error}</p>}
   <div className="shared-actions"><button type="submit" disabled={busy} className="btn btn-primary">{busy?'正在生成…':mode==='public'?'生成公开链接':'生成分享码'}</button></div>
  </form>}
 </Overlay>;
}

export function ShareButton({admin,scope}:{admin:boolean;scope:Scope}){
 const {managed}=useOrganizationBrand(),[visible,setVisible]=useState(false);
 if(!admin||!managed)return null;
 const close=()=>setVisible(false);
 return <><button type="button" onClick={()=>setVisible(true)}>分享</button>
  {visible&&createPortal(<EventShareLinks scope={scope} close={close}/>,document.body)}</>;
}

export function RedeemShare({onRedeemed,goBack}:{onRedeemed:()=>void;goBack:()=>void}){
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 async function redeem(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  if(busy)return;
  const code=String(new FormData(event.currentTarget).get('code')).trim();
  if(!code)return;
  setError('');setBusy(true);
  try{await shareRequest({action:'redeem',code});onRedeemed();}
  catch(problem){setError((problem as Error).message);}finally{setBusy(false);}
 }
 return <form className="shared-form" onSubmit={redeem}>
  <label>分享码或链接<input name="code" required autoFocus maxLength={800} autoComplete="off" placeholder="粘贴对方发来的分享码或链接"/></label>
  {error&&<p role="alert" className="error-box">{error}</p>}
  <div className="shared-actions"><button type="button" className="btn btn-quiet" onClick={goBack} disabled={busy}>返回</button><button className="btn btn-primary" disabled={busy}>{busy?'正在获取…':'添加到工作台'}</button></div>
 </form>;
}
