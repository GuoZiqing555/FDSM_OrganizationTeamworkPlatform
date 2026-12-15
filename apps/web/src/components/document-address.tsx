'use client';
import {useEffect,useState} from 'react';
import {useSearchParams} from '@/lib/tenant-navigation';
import {api} from '@/lib/api';
import {PageAddress} from './page-address';
const validId=(id:string)=>/^[0-9a-f-]{36}$/i.test(id);
export function documentTrail(search:string,currentId:string){return [...new Set(new URLSearchParams(search).get('via')?.split(',').filter(id=>validId(id)&&id!==currentId)||[])].slice(-9);}
export function documentJump(id:string,currentId:string){const path=[...documentTrail(location.search,currentId),currentId],index=path.indexOf(id),trail=index>=0?path.slice(0,index):path;return '/documents/'+id+(trail.length?'?via='+encodeURIComponent(trail.join(',')):'');}
export function DocumentAddress({id,title,eventId}:{id:string;title:string;eventId?:string}){
 const search=useSearchParams(),[parents,setParents]=useState<any[]>([]),via=search.get('via')||'';
 useEffect(()=>{let active=true;const trail=documentTrail('?via='+encodeURIComponent(via),id);Promise.all(trail.map(parent=>api<any>('documents/'+parent+'/context').catch(()=>null))).then(rows=>{if(active)setParents(rows.filter(Boolean));});return()=>{active=false;};},[id,via]);
 const kind=(d:any)=>d.kind==='sheet'?'Excel':d.kind==='survey'?'问卷':'Word';
 return <PageAddress items={[{label:'在线文档',href:'/documents'},...parents.map((p,i)=>({label:p.title+'（'+kind(p)+'）',href:'/documents/'+p.id+(i?'?via='+encodeURIComponent(parents.slice(0,i).map(p=>p.id).join(',')):'')})),...(eventId?[{label:'返回活动',href:'/events/'+eventId}]:[]),{label:title,href:'/documents/'+id+(via?'?via='+encodeURIComponent(via):'')}]}/>;
}
