'use client';
import {tenantPath} from '@/lib/tenant-path';

import {useState, type ComponentProps} from 'react';
import {Pencil} from 'lucide-react';

const address=/((?:https?:\/\/|(?<![\w@.-])www\.)[^\s<>"'，。；、！？（）【】「」]+|(?<![\w@.-])(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?:com|cn|net|org|edu|gov|io|cc|co|me|app)(?![\w-]|\.[a-z0-9])(?:[/?#][^\s<>"'，。；、！？（）【】「」]*)?)/gi;
const parts=(text:string)=>text.split(address);

function link(value:string){
 let label=value.replace(/[.,;!?]+$/,'');
 while(label.endsWith(')')&&label.split(')').length>label.split('(').length)label=label.slice(0,-1);
 try{
  const url=new URL(/^https?:\/\//i.test(label)?label:'https://'+label);
  if(/^https?:$/.test(url.protocol)&&!url.username&&!url.password)return {href:url.href,label,tail:value.slice(label.length)};
 }catch{/* Malformed addresses remain plain text. */}
}
export function LinkifiedText({text}:{text:string}){
 return <>{parts(text).map((part,index)=>{
  const item=index%2===1?link(part):undefined;
  return item?<span key={index}><a className="detected-url" href={tenantPath(item.href)} target="_blank" rel="noopener noreferrer">{item.label}</a>{item.tail}</span>:part;
 })}</>;
}
export function LinkedTextarea({value,disabled,onBlur,onFocus,...props}:ComponentProps<'textarea'>&{value:string}){
 const [editing,setEditing]=useState(false);
 if(!editing&&parts(value).some((part,index)=>index%2===1&&link(part)))return <div className="linked-field">
  <div><LinkifiedText text={value}/></div>
  {!disabled&&<button type="button" aria-label="编辑文字" title="编辑文字" onClick={()=>setEditing(true)}><Pencil size={13}/></button>}
 </div>;
 return <textarea {...props} value={value} disabled={disabled} autoFocus={editing||props.autoFocus}
  onFocus={event=>{setEditing(true);onFocus?.(event);}}
  onBlur={event=>{onBlur?.(event);setEditing(false);}}/>;
}
