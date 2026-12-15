'use client';
import {Region} from '@/components/region';
import {browserId} from '@/lib/browser-id';

import {tenantAbsolute} from '@/lib/tenant-path';

import {useEffect,useState} from 'react';
import * as Y from 'yjs';
import {useWorkspaceRequests} from '@/lib/workspace-requests';
import {useSharedWorkspace} from '@/lib/shared-workspace';
import {SurveyResultSheet} from './survey-result-sheet';
import {useDocumentVersion} from '@/lib/document-sync';
const names:Record<string,string>={heading:'标题',description:'说明文字',single:'单选题',multiple:'多选题',text:'简答题'};
export function DocumentSurvey({doc,id,editable,initialPublished,flush,anonymous=false}:{doc:Y.Doc;id:string;editable:boolean;initialPublished:boolean;flush:()=>Promise<void>;anonymous?:boolean}){
 const {post}=useWorkspaceRequests(),shared=useSharedWorkspace();
 useDocumentVersion(doc);const order=doc.getArray<string>('questions'),data=doc.getMap<any>('questionsData'),survey=doc.getMap<string>('survey');
 const [mode,setMode]=useState('edit'),[published,setPublished]=useState(initialPublished),[share,setShare]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 useEffect(()=>{setMode(!anonymous&&new URLSearchParams(location.search).get('mode')==='results'?'results':'edit');},[]);
 const rows=order.toArray().map(id=>({...(data.get(id) instanceof Y.Map?data.get(id).toJSON():data.get(id)),id}));
 const change=(qid:string,key:string,value:any)=>doc.transact(()=>{const current=data.get(qid);if(current instanceof Y.Map)current.set(key,value);else data.set(qid,{...current,[key]:value});});
 const add=(type:string)=>{const id=browserId(),q=new Y.Map();q.set('type',type);q.set('title',names[type]);q.set('required',false);if(['single','multiple'].includes(type))q.set('options',['选项一','选项二']);doc.transact(()=>{data.set(id,q);order.push([id]);});};
 const publish=async(value:boolean)=>{setBusy(true);try{await flush();const result=await post<any>('documents/'+id+'/publication',{published:value});setPublished(result.published);if(value)setShare(tenantAbsolute(result.path,shared?.hostOrigin));setError('');}catch(e:any){setError(e.message);}finally{setBusy(false);}};
 return <div className={"doc-survey "+(mode==='results'?'doc-survey-results':'')}><div className="doc-survey-actions"><Region name="document.editor.tools" items={{
   edit:<button className="btn btn-secondary" aria-pressed={mode==='edit'} onClick={()=>setMode('edit')}>编辑问卷</button>,
   results:<button disabled={anonymous} className="btn btn-secondary" aria-pressed={mode==='results'} onClick={()=>setMode('results')}>实时结果</button>,
   publish:<button className="btn btn-primary" disabled={anonymous||!editable||busy} onClick={()=>void publish(true)}>{published?'更新发布':'发布问卷'}</button>,
   pause:<button className="btn btn-quiet" disabled={anonymous||!editable||busy||!published} onClick={()=>void publish(false)}>暂停作答</button>,
  }}/><small>{published?'正在收集回答':'未发布 / 已暂停'}</small></div>{error&&<p className="error-box">{error}</p>}{share&&<div className="doc-share-link"><input aria-label="问卷填写链接" value={share} readOnly onFocus={e=>e.target.select()}/><button onClick={()=>navigator.clipboard.writeText(share).catch(()=>setError('请选中链接手动复制'))}>复制链接</button></div>}
 {mode==='results'?<SurveyResultSheet id={id}/>:<><textarea className="doc-survey-description" placeholder="问卷说明（可选）" readOnly={!editable} value={survey.get('description')||''} onChange={e=>survey.set('description',e.target.value)}/><div className="doc-question-list">{rows.map((q:any,i:number)=><article className="doc-question" key={q.id}><span>{names[q.type]}</span><input aria-label="题目或标题" value={q.title||''} maxLength={2000} disabled={!editable} onChange={e=>change(q.id,'title',e.target.value)}/>{['single','multiple'].includes(q.type)&&<textarea aria-label="每行一个选项" disabled={!editable} value={(q.options||[]).join('\n')} onChange={e=>change(q.id,'options',e.target.value.split('\n'))} placeholder="每行一个选项"/>}<div className="doc-question-controls">{!['heading','description'].includes(q.type)&&<label><input type="checkbox" disabled={!editable} checked={!!q.required} onChange={e=>change(q.id,'required',e.target.checked)}/>必填</label>}<button disabled={!editable||i===0} onClick={()=>doc.transact(()=>{order.delete(i,1);order.insert(i-1,[q.id]);})}>上移</button><button disabled={!editable||i===rows.length-1} onClick={()=>doc.transact(()=>{order.delete(i,1);order.insert(i+1,[q.id]);})}>下移</button><button disabled={!editable} onClick={()=>doc.transact(()=>{order.delete(i,1);data.delete(q.id);})}>删除</button></div></article>)}</div><div className="doc-add-buttons">{Object.entries(names).map(([type,name])=><button key={type} disabled={!editable||rows.length>=100} onClick={()=>add(type)}>+ {name}</button>)}</div></>}
 </div>;
}
