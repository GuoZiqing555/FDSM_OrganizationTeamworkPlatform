'use client';
import {useEffect,useState} from 'react';
import {api,patch} from '@/lib/api';

type Details={student_no:string;wechat:string;phone:string;enrollment_year:number|null;version:number};
const fields=[['student_no','学号',40],['wechat','微信',80],['phone','电话号码',40]] as const;

export function ContactInformation({personId,editable=false,admin=false,onSaved}:{personId?:string;editable?:boolean;admin?:boolean;onSaved?:(value:Details)=>void}){
 const [value,setValue]=useState<Details>(),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
 const [adminEditing,setAdminEditing]=useState(false);
 const editing=editable||adminEditing;
 const path=editable?'me/contacts':`directory/${personId}/contacts`;
 useEffect(()=>{
  let live=true;
  setValue(undefined);setAdminEditing(false);setError('');setMessage('');
  api<Details>(path).then(data=>{if(live)setValue(data);}).catch(e=>{if(live)setError(e.message);});
  return()=>{live=false;};
 },[path]);
 async function save(e:React.FormEvent<HTMLFormElement>){
  e.preventDefault();if(!value||busy)return;
  const data=new FormData(e.currentTarget),year=String(data.get('enrollment_year')||'').trim();
  setBusy(true);setError('');setMessage('');
  try{
   const next=await patch<Details>(path,{student_no:data.get('student_no'),wechat:data.get('wechat'),
    phone:data.get('phone'),enrollment_year:year?Number(year):null,expected_version:value.version});
   setValue(next);setMessage('个人信息已更新');setAdminEditing(false);onSaved?.(next);
  }catch(e:any){setError(e.message);}finally{setBusy(false);}
 }
 return <section className="panel contact-information">
  <div className="panel-head"><h3>{editing?'个人信息':'联系方式'}</h3>{admin&&!editing&&value&&<button type="button" className="btn btn-quiet" onClick={()=>setAdminEditing(true)}>编辑个人信息</button>}</div>
  {editing&&<p className="muted">年级会显示在人员档案中。只有你和组织授权的成员能看到学号和联系方式。</p>}
  {error&&<p role="alert" className="error-box">{error}</p>}
  {message&&<p role="status" className="notice">{message}</p>}
  {value?(editing?<form key={`${path}-${value.version}`} onSubmit={save} className="form-stack">
   <label>年级（入学年份）<input name="enrollment_year" type="number" min={1900} max={2199} step={1}
    defaultValue={value.enrollment_year??''} placeholder="例如 2024" disabled={busy}/></label>
   {fields.map(([key,label,max])=><label key={key}>{label}<input name={key} defaultValue={value[key]||''} maxLength={max}
    type={key==='phone'?'tel':'text'} autoComplete={key==='phone'?'tel':'off'} disabled={busy}/></label>)}
   <div className="button-group"><button type="submit" className="btn btn-secondary" disabled={busy}>{busy?'保存中…':'保存个人信息'}</button>
    {adminEditing&&<button type="button" className="btn btn-quiet" disabled={busy} onClick={()=>{setAdminEditing(false);setError('');}}>取消</button>}</div>
  </form>:<dl className="contact-fields">{fields.map(([key,label])=><div key={key}><dt>{label}</dt><dd>{value[key]||'未填写'}</dd></div>)}</dl>):!error&&<p className="muted">正在加载…</p>}
 </section>;
}
