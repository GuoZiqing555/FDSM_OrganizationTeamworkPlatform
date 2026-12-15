'use client';
import {browserId} from '@/lib/browser-id';

import {useParams} from '@/lib/tenant-navigation';
import {useEffect,useRef,useState} from 'react';
import {api,post} from '@/lib/api';
export default function PublicSurveyPage(){
 const {token}=useParams<{token:string}>(),[form,setForm]=useState<any>(null),[answers,setAnswers]=useState<Record<string,any>>({}),[done,setDone]=useState(false),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const responseId=useRef('');
 useEffect(()=>{responseId.current=browserId();void api<any>('public/forms/'+token).then(setForm).catch(e=>setError(e.message));},[token]);
 const submit=async(event:React.FormEvent)=>{event.preventDefault();setBusy(true);try{await post('public/forms/'+token,{response_id:responseId.current,publication:form.publication,answers});setDone(true);}catch(e:any){setError(e.message);}finally{setBusy(false);}};
 return <main className="public-form"><section className="public-form-card">{done?<><h1>感谢你的填写</h1><p>回答已经提交。</p></>:<>{error&&<p className="error-box" role="alert">{error}</p>}{!form&&!error&&<p>正在加载问卷…</p>}{form&&<form onSubmit={submit}><h1>{form.schema.title}</h1><p>{form.schema.description}</p>{form.schema.questions.map((q:any)=>q.type==='heading'?<h2 key={q.id}>{q.title}</h2>:q.type==='description'?<p key={q.id}>{q.title}</p>:<fieldset className="public-question" key={q.id}><legend>{q.title}{q.required?' *':''}</legend>{q.type==='text'?<textarea required={q.required} maxLength={10000} value={answers[q.id]||''} onChange={e=>setAnswers(v=>({...v,[q.id]:e.target.value}))}/>:<div className="public-options">{q.options.map((option:string)=><label key={option}><input type={q.type==='multiple'?'checkbox':'radio'} name={q.id} required={q.type==='single'&&q.required} checked={q.type==='multiple'?(answers[q.id]||[]).includes(option):answers[q.id]===option} onChange={e=>setAnswers(v=>({...v,[q.id]:q.type==='multiple'?e.target.checked?[...(v[q.id]||[]),option]:(v[q.id]||[]).filter((x:string)=>x!==option):option}))}/>{option}</label>)}</div>}</fieldset>)}<button type="submit" className="btn btn-primary" disabled={busy}>{busy?'正在提交…':'提交回答'}</button></form>}</>}</section></main>;
}
