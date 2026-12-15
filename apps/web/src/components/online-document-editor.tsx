'use client';
import {tenantPath,tenantAbsolute} from '@/lib/tenant-path';

import {useRef,useState} from 'react';
import {PermissionButton} from './permission-settings';
import {Region} from './region';
import {Share2,Download} from 'lucide-react';
import {useWorkspaceRequests} from '@/lib/workspace-requests';
import {useSharedWorkspace} from '@/lib/shared-workspace';
import Link from '@/lib/tenant-navigation';
import {useDocumentSync,useDocumentVersion} from '@/lib/document-sync';
import {DocumentAddress,documentJump} from './document-address';
import {DocumentWord} from './document-word';
import {DocumentSheet} from './document-sheet';
import {DocumentSurvey} from './document-survey';
import {downloadFile} from './selection';
import {EditableSheetCopyButton} from './editable-sheet-copy';
function Editor({record,doc,peers,flush}:{record:any;doc:any;peers:any[];flush:()=>Promise<void>}){
 const shared=useSharedWorkspace(),{api,post,remove:removeApi}=useWorkspaceRequests();
 useDocumentVersion(doc);const meta=doc.getMap('meta'),title=String(meta.get('title')||record.title),area=useRef<HTMLDivElement>(null);
 const [share,setShare]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const exportDoc=async(format?:'docx')=>{setBusy(true);setError('');try{await flush();if(format==='docx'){if(shared?.full)await shared.exportFile('document_export_word',title+'.docx',undefined,record.id);else await downloadFile('documents/'+record.id+'/export.docx',title+'.docx');return;}if(record.kind==='sheet'){if(shared?.full)await shared.exportFile('document_export_sheet',title+'.xlsx',undefined,record.id);else await downloadFile('documents/'+record.id+'/export.xlsx',title+'.xlsx');return;}const node=area.current?.querySelector('.doc-word-canvas');if(!node)throw Error('编辑器尚未加载');await post('documents/'+record.id+'/export-pdf');const html2pdf=(await import('html2pdf.js')).default;await html2pdf().set({margin:12,filename:title+'.pdf',image:{type:'jpeg',quality:.98},html2canvas:{scale:2},jsPDF:{unit:'mm',format:'a4',orientation:'portrait'}}).from(node as HTMLElement).save();}catch(e:any){setError(e.message);}finally{setBusy(false);}};
 const remove=async()=>{if(!confirm('确定删除这个在线文档吗？删除后将从在线文档列表隐藏。'))return;try{await removeApi('documents/'+record.id);location.href=tenantPath(shared?.full?shared.projectHref():'/documents');}catch(e:any){setError(e.message);}};
 return <><div className={"doc-editor doc-editor-"+record.kind}><header className="doc-editor-head">{shared?.full?<nav className="project-breadcrumb"><Link href={shared.projectHref()}>{shared.grant.project_name}</Link><span>›</span><span>{title}</span></nav>:<DocumentAddress id={record.id} title={title} eventId={record.source_event_id}/>}<input className="doc-name" aria-label="文档名称" disabled={!record.can_edit} value={title} maxLength={120} onChange={e=>meta.set('title',e.target.value)}/><div className="doc-editor-actions"><Region name="document.actions" items={{
   permissions:<PermissionButton resource="document" id={record.id} restricted={record.permissions_restricted} changed={flush} beforeOpen={flush}/>,
   copy:record.can_copy&&<EditableSheetCopyButton id={record.id} kind={record.kind} beforeCopy={flush}/>,
   presence:<span className="doc-online" title={peers.map(p=>p.display_name).join('、')}><i/>{peers.length} 人在线</span>,
   share:<button className="btn btn-secondary" onClick={async()=>{try{await flush();setShare(tenantAbsolute((await api<any>('documents/'+record.id+'/share')).path,shared?.hostOrigin));}catch(e:any){setError(e.message);}}}><Share2 size={15}/>分享</button>,
   exportWord:record.kind==='word'&&<button className="btn btn-secondary" disabled={busy} onClick={()=>void exportDoc('docx')}><Download size={15}/>导出 Word</button>,
   export:record.kind!=='survey'&&<button className="btn btn-secondary" disabled={busy} onClick={()=>void exportDoc()}><Download size={15}/>{busy?'正在导出…':record.kind==='sheet'?'导出 Excel':'导出 PDF'}</button>,
   remove:record.can_delete&&<button className="btn btn-quiet" onClick={()=>void remove()}>删除</button>,
  }}/></div></header>
 {error&&<p className="error-box">{error}</p>}{share&&<div className="doc-share-link"><input aria-label="分享链接" readOnly value={share} onFocus={e=>e.target.select()}/><button onClick={()=>navigator.clipboard.writeText(share).catch(()=>setError('请选中链接手动复制'))}>复制链接</button><small>{record.kind==='survey'?'发布后可通过链接填写':'接收者按文档的查看与编辑权限访问'}</small></div>}
 {record.source_event_id&&<p className="sheet-notice">任务、物料和人员随活动实时更新；可在负责人栏直接调整分工。</p>}{record.source_survey_id&&<p className="sheet-notice">此表格由问卷作答自动整理，原始答案不可手动修改。<a href={tenantPath(shared?.full?shared.documentHref(record.source_survey_id)+'&mode=results':"/documents/"+record.source_survey_id+"?mode=results")}>返回问卷</a></p>}<div ref={area} className="doc-editor-body">{record.kind==='word'?<DocumentWord id={record.id} doc={doc} editable={record.can_edit} flush={flush}/>:record.kind==='sheet'?<DocumentSheet doc={doc} editable={record.can_edit} taskId={record.task_id} documentId={record.id} bindings={record.bindings||{}} eventView={!!record.source_event_id} canEditFields={record.can_edit_fields} refresh={flush} openDocument={async(id)=>{await flush();location.href=tenantPath(shared?.full?shared.documentHref(id):documentJump(id,record.id));}}/>:<DocumentSurvey id={record.id} doc={doc} editable={record.can_edit} initialPublished={record.published} anonymous={record.anonymous} flush={flush}/>}</div></div></>;
}
export function OnlineDocumentEditor({id}:{id:string}){
 const {record,doc,peers,error,flush}=useDocumentSync(id);
 return <>{error&&<p className="error-box" role="alert">{error}<button onClick={()=>void flush().catch(()=>{})}>重试同步</button></p>}{record&&doc?<Editor record={record} doc={doc} peers={peers} flush={flush}/>:!error&&<p className="muted">正在打开在线文档…</p>}</>;
}
