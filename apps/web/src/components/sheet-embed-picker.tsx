'use client';
import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {useWorkspaceRequests} from '@/lib/workspace-requests';
import {useSharedWorkspace} from '@/lib/shared-workspace';
import {Overlay} from './workspace-ui';
import {FilePicker} from './selection';
export function SheetEmbedPicker({kind,close,select,taskId,documentId}:{kind:'asset'|'document';close:()=>void;select:(row:any)=>void;taskId?:string;documentId?:string}){
 const {api,post}=useWorkspaceRequests(),shared=useSharedWorkspace();
 const [ids,setIds]=useState<string[]>([]),[rows,setRows]=useState<any[]>([]),[search,setSearch]=useState(''),[page,setPage]=useState(0),[total,setTotal]=useState(0),[error,setError]=useState(''),[busy,setBusy]=useState(false),input=useRef<HTMLInputElement>(null);
 useEffect(()=>{if(kind!=='document')return;let active=true;api<any>('documents?limit=30&offset='+page*30+'&search='+encodeURIComponent(search)).then(r=>{if(active){setRows(r.items);setTotal(r.total);}}).catch(e=>{if(active)setError(e.message);});return()=>{active=false;};},[kind,search,page,api]);
 const upload=async(file?:File)=>{if(!file)return;setBusy(true);setError('');try{
  let result;
  if(shared?.full){
   if(!taskId||!documentId)throw new Error('请从本组织的资料列表选择要嵌入的文件');
   result=await shared.uploadFile(taskId,null,file,undefined,undefined,documentId);
  }else{
   const form=new FormData();form.append('file',file);result=await post<{asset_id:string}>('assets/upload',form);
  }
  select({id:result.asset_id,label:file.name});
 }catch(e:any){setError(e.message);}finally{setBusy(false);}};
 const choose=async()=>{setBusy(true);try{
  const file=shared?.full?(await api<any[]>('file-picker')).find(row=>row.id===ids[0]):await api<any>('assets/'+ids[0]);
  if(!file)throw new Error('该文件已移除，请重新选择');
  select({id:file.id,label:file.title});
 }catch(e:any){setError(e.message);}finally{setBusy(false);}};
 return createPortal(<Overlay title={kind==='asset'?'嵌入文件':'嵌入在线文档'} close={close} className="assignee-side-dialog sheet-relation-dialog">{error&&<p className="error-box">{error}</p>}{kind==='asset'?<><FilePicker value={ids} onChange={value=>setIds(value.length?[value.at(-1)!]:[])}/><div className="button-group"><button type="button" disabled={!ids.length||busy} className="btn btn-primary" onClick={()=>void choose()}>嵌入所选文件</button><button type="button" disabled={busy} className="btn btn-secondary" onClick={()=>input.current?.click()}>从本地上传</button><input ref={input} hidden type="file" onChange={e=>void upload(e.target.files?.[0])}/></div></>:<><input aria-label="搜索在线文档" placeholder="搜索文档名称" value={search} onChange={e=>{setSearch(e.target.value);setPage(0);}}/><div className="picker-options">{rows.map(row=><button type="button" className="sheet-document-option" key={row.id} onClick={()=>select({id:row.id,label:row.title})}><strong>{row.title}</strong><small>{row.kind==='sheet'?'Excel':row.kind==='survey'?'问卷':'Word'} · {row.creator_name}</small></button>)}</div><div className="button-group"><button disabled={!page} onClick={()=>setPage(p=>p-1)}>上一页</button><span>{page+1}</span><button disabled={(page+1)*30>=total} onClick={()=>setPage(p=>p+1)}>下一页</button></div></>}</Overlay>,document.body);
}
