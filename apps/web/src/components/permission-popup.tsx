'use client';

import {useEffect,useId,useRef,type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {X} from 'lucide-react';

export function PermissionPopup({open=true,title,description,close,busy=false,children,footer}:{
 open?:boolean;title:string;description?:string;close:()=>void;busy?:boolean;children:ReactNode;footer:ReactNode;
}){
 const label=useId(),dialog=useRef<HTMLDivElement>(null);
 useEffect(()=>{
  if(!open)return;
  const previous=document.activeElement as HTMLElement|null;
  dialog.current?.focus();
  return()=>{if(previous?.isConnected)previous.focus({preventScroll:true});};
 },[open]);
 return createPortal(<div className="modal-backdrop permission-backdrop" hidden={!open} inert={!open} onClick={event=>event.stopPropagation()}
  onMouseDown={event=>{event.stopPropagation();if(event.target===event.currentTarget&&!busy)close();}}>
  <div ref={dialog} tabIndex={-1} className="permission-dialog" role="dialog" aria-modal="true" aria-labelledby={label} onKeyDown={event=>{
   event.stopPropagation();
   if(event.key==='Escape'&&!busy)close();
   if(event.key!=='Tab')return;
   const nodes=Array.from(dialog.current?.querySelectorAll<HTMLElement>('button,input,select,a[href]')??[])
    .filter(node=>!node.matches(':disabled')&&node.getClientRects().length);
   const first=nodes[0],last=nodes.at(-1);
   if(!first||!last)return;
   if(event.shiftKey&&(document.activeElement===first||document.activeElement===dialog.current)){event.preventDefault();last.focus();}
   else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}
  }}>
   <header><div><h2 id={label}>{title}</h2>{description&&<p>{description}</p>}</div>
    <button type="button" className="icon-button" aria-label="关闭权限设置" disabled={busy} onClick={close}><X size={18}/></button>
   </header>
   <div className="permission-dialog-content">{children}</div>
   <footer>{footer}</footer>
  </div>
 </div>,document.body);
}
