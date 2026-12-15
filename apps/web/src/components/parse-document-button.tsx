'use client';
import {tenantPath} from '@/lib/tenant-path';

import {useFeatures} from '@/lib/features';
import {useState} from 'react';
import {post} from '@/lib/api';
import {useSharedWorkspace} from '@/lib/shared-workspace';
export function ParseDocumentButton({assetId,versionId,name,taskId,canEdit,flush}:{assetId:string;versionId?:string;name:string;taskId?:string;canEdit:boolean;flush?:()=>Promise<boolean>}){
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const kind=/\.(xlsx|csv)$/i.test(name)?'sheet':/\.docx$/i.test(name)?'word':null;
 const {flags,ready}=useFeatures();
 const shared=useSharedWorkspace();
 if(!kind||!canEdit||!ready||!(shared?.full?shared.display?.documents:!shared&&flags.documents))return null;
 const parse=async()=>{if(busy)return;setBusy(true);setError('');try{
  if(flush&&!await flush())return;
  const body={asset_id:assetId,version_id:versionId,task_id:taskId,kind};
  const r=shared?.full?await shared.operation<{id:string}>({kind:'document_parse',body}):await post<{id:string}>('documents/parse-asset',body);
  location.href=tenantPath(shared?.full?shared.documentHref(r.id):'/documents/'+r.id);
 }catch(e:any){setError(e.message);}finally{setBusy(false);}};
 return <span className="document-parse-action"><button type="button" className="btn btn-quiet btn-small" disabled={busy} title="实验功能：提取支持的文字、表格与基本格式；不保留复杂排版、宏和公式逻辑。原文件保留。" onClick={()=>void parse()}>{busy?'解析中…':`解析为在线 ${kind==='sheet'?'Excel':'Word'}（实验）`}</button>{error&&<small role="alert">{error}</small>}</span>;
}
