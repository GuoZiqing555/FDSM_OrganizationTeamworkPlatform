'use client';
import {browserId} from '@/lib/browser-id';

import {useEffect,useRef,useState} from 'react';
import * as Y from 'yjs';
import {useWorkspaceRequests} from './workspace-requests';
export const encodeUpdate=(bytes:Uint8Array)=>{let value='';for(let i=0;i<bytes.length;i+=32768)value+=String.fromCharCode(...bytes.subarray(i,i+32768));return btoa(value);};
export const decodeUpdate=(value:string)=>Uint8Array.from(atob(value),c=>c.charCodeAt(0));
export function useDocumentSync(id:string){
 const {api,post}=useWorkspaceRequests();
 const [record,setRecord]=useState<any>(null),[doc,setDoc]=useState<Y.Doc|null>(null),[peers,setPeers]=useState<any[]>([]),[error,setError]=useState('');
 const flushRef=useRef<()=>Promise<void>>(async()=>{});
 useEffect(()=>{
  setRecord(null);setDoc(null);setError('');
  let active=true,current:Y.Doc|undefined,timer:ReturnType<typeof setTimeout>|undefined,interval:ReturnType<typeof setInterval>|undefined;
  let mayEdit=false;
  let pending:Uint8Array[]=[],flight:Promise<void>|null=null,lastSnapshot='';
  const session=browserId();
  const sync=async():Promise<void>=>{
   if(flight){await flight;if(pending.length)return sync();return;}
   if(!current)return;
   const batch=pending;pending=[];
   const vector=encodeUpdate(Y.encodeStateVector(current));
   flight=(async()=>{try{
    const result=await post<any>('documents/'+id+'/sync',{session_id:session,vector,...(batch.length?{update:encodeUpdate(Y.mergeUpdates(batch))}:{})});
    if(result.reset_state){if(active&&result.reset_state!==lastSnapshot){const next=new Y.Doc();Y.applyUpdate(next,decodeUpdate(result.reset_state));const old=current;current=next;lastSnapshot=result.reset_state;setDoc(next);old?.destroy();}}
    else Y.applyUpdate(current!,decodeUpdate(result.update),'remote');
    mayEdit=!!result.can_edit;if(active){setRecord((info:any)=>({...info,can_edit:result.can_edit,permissions_restricted:result.permissions_restricted,bindings:result.bindings||{}}));setPeers(result.peers);setError('');}
   }catch(e:any){pending=[...batch,...pending];if(active&&(e.status===403||e.status===404)){mayEdit=false;setDoc(null);setRecord(null);}if(active)setError('同步未完成：'+e.message+'。修改仍保留在当前页面，请重试。');throw e;}
   finally{flight=null;}})();
   await flight;
   if(pending.length)return sync();
  };
  flushRef.current=sync;
  const unload=(event:BeforeUnloadEvent)=>{if(pending.length||flight){event.preventDefault();event.returnValue='';}};
  window.addEventListener('beforeunload',unload);
  api<any>('documents/'+id).then(info=>{
   if(!active)return;current=new Y.Doc();Y.applyUpdate(current,decodeUpdate(info.state));lastSnapshot=info.state;mayEdit=!!info.can_edit;setRecord(info);setDoc(current);
   current.on('update',(update:Uint8Array,origin:any)=>{if(origin==='remote'||!mayEdit)return;pending.push(update);if(timer)clearTimeout(timer);timer=setTimeout(()=>void sync().catch(()=>{}),250);});
   void sync().catch(()=>{});
   interval=setInterval(()=>void sync().catch(()=>{}),1800);
  }).catch(e=>{if(active)setError(e.message);});
  return()=>{active=false;if(timer)clearTimeout(timer);if(interval)clearInterval(interval);window.removeEventListener('beforeunload',unload);
   // Persist queued edits when navigating inside the application.
   void sync().catch(()=>{}).finally(()=>{current?.destroy();void post('documents/'+id+'/leave',{session_id:session}).catch(()=>{});});
  };
 },[id,api,post]);
 return {record,doc,peers,error,flush:()=>flushRef.current()};
}
export function useDocumentVersion(doc:Y.Doc){const [v,setV]=useState(0);useEffect(()=>{const refresh=()=>setV(x=>x+1);doc.on('update',refresh);return()=>doc.off('update',refresh);},[doc]);return v;}
