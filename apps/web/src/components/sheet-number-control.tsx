'use client';
import {useEffect,useState} from 'react';
export function SheetNumberControl({label,value,min,max,disabled,onCommit}:{label:string;value:number;min:number;max:number;disabled:boolean;onCommit:(value:number)=>void}){
 const [draft,setDraft]=useState(String(value));useEffect(()=>setDraft(String(Math.round(value*100)/100)),[value]);
 const save=()=>{const n=Number(draft);if(draft!==''&&Number.isFinite(n)){const v=Math.max(min,Math.min(max,n));onCommit(v);setDraft(String(v));}else setDraft(String(value));};
 return <label className="sheet-number-control">{label}<input aria-label={label} type="number" min={min} max={max} disabled={disabled} value={draft} onChange={e=>setDraft(e.target.value)} onBlur={save} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();save();}if(e.key==='Escape')setDraft(String(value));}}/></label>;
}
