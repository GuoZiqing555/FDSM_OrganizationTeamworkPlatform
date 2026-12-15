'use client';
import {useEffect,useState} from 'react';
import Link from '@/lib/tenant-navigation';
import {useWorkspaceRequests} from '@/lib/workspace-requests';
import {useDocumentSync} from '@/lib/document-sync';
import {DocumentSheet} from './document-sheet';
import {downloadFile} from './selection';
import {EditableSheetCopyButton} from './editable-sheet-copy';
function ResultGrid({id}:{id:string}){
 const {doc,record,error}=useDocumentSync(id),[downloadError,setDownloadError]=useState('');
 return <>{(error||downloadError)&&<p className="error-box">{error||downloadError}</p>}{doc&&record?<><div className="doc-result"><span>每列一个题目，每行一份作答 · 新回答自动同步</span><div>{record.can_copy&&<EditableSheetCopyButton id={id} endpoint="editable-copy"/>}<Link className="btn btn-secondary" href={'/documents/'+id}>打开在线表格 ↗</Link><button className="btn btn-secondary" onClick={()=>downloadFile('documents/'+id+'/export.xlsx',record.title+'.xlsx').catch(e=>setDownloadError(e.message))}>导出 Excel</button></div></div><DocumentSheet doc={doc} editable={false}/></>:<p className="muted">正在加载结果表格…</p>}</>;
}
export function SurveyResultSheet({id}:{id:string}){
 const {api,post}=useWorkspaceRequests();
 const [sheetId,setSheetId]=useState(''),[error,setError]=useState('');
 useEffect(()=>{let active=true;post<any>('documents/'+id+'/results-sheet').then(v=>{if(active)setSheetId(v.id);}).catch(e=>{if(active)setError(e.message);});return()=>{active=false;};},[id]);
 return <div className="doc-results">{error&&<p className="error-box">{error}</p>}{sheetId?<ResultGrid id={sheetId}/>:!error&&<p className="muted">正在整理问卷结果…</p>}</div>;
}
