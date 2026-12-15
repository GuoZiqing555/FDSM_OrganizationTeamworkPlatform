'use client';
import {useState} from 'react';
import {useRouter} from '@/lib/tenant-navigation';
import {Copy} from 'lucide-react';
import {useWorkspaceRequests} from '@/lib/workspace-requests';
import {useSharedWorkspace} from '@/lib/shared-workspace';
export function EditableSheetCopyButton({id,kind='sheet',endpoint='copy',beforeCopy}:{id:string;kind?:'sheet'|'survey'|'word';endpoint?:'copy'|'editable-copy';beforeCopy?:()=>Promise<void>}){
 const router=useRouter(),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const shared=useSharedWorkspace(),{post}=useWorkspaceRequests();
 const create=async()=>{if(busy)return;setBusy(true);setError('');try{await beforeCopy?.();const result=await post<{id:string}>('documents/'+id+'/'+endpoint);router.push(shared?.full?shared.documentHref(result.id):'/documents/'+result.id);}catch(e:any){setError(e.message);}finally{setBusy(false);}};
 const label=endpoint==='editable-copy'?'导出为可编辑副本':kind==='survey'?'复制为新问卷':'创建副本';
 return <span className="doc-copy-action"><button className="btn btn-secondary" disabled={busy} onClick={()=>void create()} title={kind==='survey'?'复制相同问卷设计并保留任务绑定':'创建独立在线文档副本'}><Copy size={15}/>{busy?'正在生成…':label}</button>{error&&<small role="alert">{error}</small>}</span>;
}
