'use client';
import {useRef,useState} from 'react';
import {ChevronLeft,ChevronRight} from 'lucide-react';

export function Pagination({page,onChange,total,pageSize=25,totalPages,hasMore,disabled=false,previousLabel='上一页',nextLabel='下一页'}:{page:number;onChange:(page:number)=>void;total?:number;pageSize?:number;totalPages?:number;hasMore?:boolean;disabled?:boolean;previousLabel?:string;nextLabel?:string}){
 const pages=totalPages===undefined?(total===undefined?undefined:Math.max(1,Math.ceil(total/pageSize))):Math.max(1,totalPages);
 const [draft,setDraft]=useState<string|null>(null);
 const cancel=useRef(false);
 function jump(){
  setDraft(null);
  if(cancel.current||disabled||draft===null||!/^\d+$/.test(draft))return;
  const entered=Number(draft);
  if(!Number.isSafeInteger(entered))return;
  const next=Math.min(pages??Number.MAX_SAFE_INTEGER,Math.max(1,entered))-1;
  if(next!==page)onChange(next);
 }
 return <nav className="list-pagination" aria-label="列表分页">
  {total!==undefined&&<span className="pagination-total">共 {total} 项</span>}
  <button type="button" className="btn btn-quiet btn-small" aria-label={previousLabel} disabled={disabled||page===0} onClick={()=>onChange(page-1)}><ChevronLeft size={14}/>{previousLabel}</button>
  {draft===null?<button type="button" className="pagination-number" title="点击输入页码" aria-live="polite" disabled={disabled||pages===1}
   onClick={()=>{cancel.current=false;setDraft(String(page+1));}}>第 {page+1}{pages!==undefined?` / ${pages}`:''} 页</button>:
   <span className="pagination-number-edit">第 <input aria-label="跳转页码" inputMode="numeric" autoFocus value={draft} disabled={disabled}
    size={Math.max(2,String(pages??page+1).length)} onFocus={event=>event.currentTarget.select()}
    onChange={event=>setDraft(event.target.value.replace(/[^0-9]/g,''))} onBlur={jump} onKeyDown={event=>{
     if(event.key==='Enter'){event.preventDefault();event.currentTarget.blur();}
     if(event.key==='Escape'){event.preventDefault();cancel.current=true;event.currentTarget.blur();}
    }}/>{pages!==undefined?` / ${pages}`:''} 页</span>}
  <button type="button" className="btn btn-quiet btn-small" aria-label={nextLabel} disabled={disabled||!(hasMore??(pages!==undefined&&page+1<pages))} onClick={()=>onChange(page+1)}>{nextLabel}<ChevronRight size={14}/></button>
 </nav>;
}

/** Preserve off-page edits; filters reset the visible page and deletion clamps it. */
export function useLocalPagination<T>(rows:T[],resetKey='',size=25){
 const [position,setPosition]=useState({key:resetKey,offset:0});
 const page=position.key===resetKey?Math.min(Math.floor(position.offset/size),Math.max(0,Math.ceil(rows.length/size)-1)):0;
 return {items:rows.slice(page*size,(page+1)*size),page,setPage:(value:number)=>setPosition({key:resetKey,offset:Math.max(0,value)*size}),total:rows.length,pageSize:size};
}
