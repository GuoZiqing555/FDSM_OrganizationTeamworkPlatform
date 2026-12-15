'use client';

import {useLayoutEffect,useId,useRef,useState,type ReactNode} from 'react';
import {Bell,CheckCircle2,Contact,Mail,MessageCircle,Smartphone,X} from 'lucide-react';
import {useRetainedSurface,useStepMotion} from '@/lib/motion';

const pictures={
 email:[Mail,'接收邮箱','验证邮件'],receiver:[Contact,'通知服务','个人接收编号'],
 wechat:[Smartphone,'微信','公众号会话'],scan:[MessageCircle,'公众号','发送绑定指令'],
 code:[MessageCircle,'本次确认码','• • • • • •'],done:[CheckCircle2,'绑定成功','当前组织'],
} as const;

export function useBindingSteps(){
 const [current,setStep]=useState(0);
 const step=useRetainedSurface(current||null,true,'--motion-dialog-exit')??0;
 return {step,setStep,open:current>0};
}

export function BindingGuide({open,step,total,title,description,picture,receiver,children,back,close,error,busy}:{
 open:boolean;step:number;total:number;title:string;description:string;picture:keyof typeof pictures;receiver?:{service:string;label:string};children:ReactNode;
 back?:()=>void;close:()=>void;error:string;busy:boolean;
}){
 const ref=useRef<HTMLDialogElement>(null),heading=useRef<HTMLHeadingElement>(null),id=useId();
 const content=useStepMotion<HTMLDivElement>(step);
 const [Symbol,label,detail]=pictures[picture];
 useLayoutEffect(()=>{
  if(!open)return;
  const dialog=ref.current!;
  dialog.showModal();
  return()=>dialog.close();
 },[open]);
 useLayoutEffect(()=>{
  if(!open)return;
  if(ref.current)ref.current.scrollTop=0;
  heading.current?.focus({preventScroll:true});
 },[open,step]);
 return <dialog ref={ref} inert={!open} className="binding-guide" aria-labelledby={id} onCancel={e=>{e.preventDefault();if(!busy)close();}}>
  <header><span>设置通知 · 第 {step} 步，共 {total} 步</span>
   <button className="btn btn-quiet" aria-label="关闭" type="button" disabled={busy} onClick={close}><X size={18}/></button></header>
  <div className="binding-progress" role="progressbar" aria-label="绑定进度" aria-valuemin={0} aria-valuenow={step} aria-valuemax={total}>
   <i style={{transform:'scaleX('+step/total+')'}}/>
  </div>
  <div ref={content} className="binding-step">
    {picture!=='scan'&&<div className="binding-picture" aria-hidden="true">
     <div><Symbol size={26}/><span>{receiver?.service??label}<b>{receiver?.label??detail}</b></span><Bell size={17}/></div>
    </div>}
    <h3 tabIndex={-1} ref={heading} id={id}>{title}</h3>
    <p className="binding-instruction">{description}</p>
    {error&&<p role="alert" className="error-box">{error}</p>}
    {children}
  </div>
  {back&&<button type="button" disabled={busy} className="btn btn-quiet" onClick={back}>上一步</button>}
 </dialog>;
}

export function ConfirmationCode({value,set,busy,confirm}:{value:string;set:(v:string)=>void;busy:boolean;confirm:()=>void}){
 return <form className="binding-fields" onSubmit={event=>{event.preventDefault();confirm();}}>
  <label>六位确认码<input inputMode="numeric" autoComplete="one-time-code" maxLength={6} pattern="[0-9]{6}" required
   placeholder="输入六位数字" value={value} onChange={event=>set(event.target.value.replace(/\D/g,''))}/></label>
  <button className="btn btn-primary" disabled={busy||value.length!==6}>确认绑定</button>
 </form>;
}
