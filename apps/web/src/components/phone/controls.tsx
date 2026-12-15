'use client';
import {useContext,useRef,useState} from 'react';
import {ChevronDown,SlidersHorizontal} from 'lucide-react';
import {PhoneShell} from '@/lib/phone';

// Restrict drag dismissal to the handle. Scrolling and editing the body never moves a sheet.
export function SheetHandle({close}:{close:()=>void}){
 const start=useRef<number|null>(null);
 const phone=useContext(PhoneShell);
 if(!phone)return null;
 return <div aria-hidden="true" className="phone-grip"
  onPointerDown={e=>{
   if(!e.isPrimary||e.button!==0)return;
   start.current=e.clientY;
   e.currentTarget.setPointerCapture(e.pointerId);
  }}
  onPointerMove={e=>{
   if(start.current===null||!e.isPrimary)return;
   const distance=Math.max(0,e.clientY-start.current);
   e.currentTarget.parentElement?.style.setProperty('--sheet-drag',distance+'px');
  }}
  onLostPointerCapture={e=>{
   if(!e.isPrimary)return;
   start.current=null;
   e.currentTarget.parentElement?.style.removeProperty('--sheet-drag');
  }}
  onPointerUp={e=>{
   if(!e.isPrimary||start.current===null)return;
   e.currentTarget.parentElement?.style.removeProperty('--sheet-drag');
   if(e.clientY-start.current>80)close();
   start.current=null;
  }}
 />;
}

// The fields stay mounted. The page still owns the query, options and reset behaviour.
export function FilterToggle({values}:{values:unknown[]}){
 const [open,setOpen]=useState(false);
 const phone=useContext(PhoneShell);
 if(!phone)return null;
 const count=values.filter(Boolean).length;
 return <button className="phone-filter" type="button" aria-expanded={open} onClick={()=>setOpen(!open)}>
  <SlidersHorizontal size={16}/>{open?'收起':'筛选'}{count>0&&<b>{count}</b>}
 </button>;
}

export function ToolToggle(){
 const [open,setOpen]=useState(false);
 const phone=useContext(PhoneShell);
 return phone?<button type="button" className="phone-tools" aria-expanded={open} onClick={()=>setOpen(!open)}>
  {open?'收起':'更多操作'}<ChevronDown size={15}/>
 </button>:null;
}
