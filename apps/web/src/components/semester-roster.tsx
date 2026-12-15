'use client';
import {browserId} from '@/lib/browser-id';

import {useEffect,useRef,useState} from 'react';
import {api,post} from '@/lib/api';
import {currentSemester,semesterLabel} from '@/lib/semesters';
import {useSearchParams} from '@/lib/tenant-navigation';

type Entry={key:string;department:string;position:string;name:string;person_id?:string;username?:string;choice?:string};
type Department={id:string;name:string;deleted_at?:string|null;positions?:string[]};
export function SemesterRoster({saved}:{saved?:()=>void}){
 const query=useSearchParams();
 const [term,setTerm]=useState(()=>{const year=Number(query?.get('year')),season=query?.get('season');return year>=1900&&year<=2199&&(season==='spring'||season==='autumn')?{semester_year:year,semester_season:season}:currentSemester();}),[year,setYear]=useState(()=>String(term.semester_year));
 const [data,setData]=useState<{revision:string;entries:Entry[];departments:Department[]}>(),[entries,setEntries]=useState<Entry[]>([]);
 const [texts,setTexts]=useState<Record<string,string>>({});
 const [preview,setPreview]=useState<any>(),[submitted,setSubmitted]=useState<Entry[]>([]);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
 const request=useRef(0),body=useRef<HTMLDivElement>(null);
 async function load(){
  const seq=++request.current;setBusy(true);setError('');setData(undefined);setPreview(undefined);
  if(body.current)body.current.scrollTop=0;
  try{
   const result=await api<NonNullable<typeof data>>(`admin/semester-roster?semester_year=${term.semester_year}&semester_season=${term.semester_season}`);
   if(seq!==request.current)return;
   setData(result);setEntries(result.entries);setTexts({});
  }catch(e:any){if(seq===request.current)setError(e.message);}
  finally{if(seq===request.current)setBusy(false);}
 }
 useEffect(()=>{void load();return()=>{request.current++;};},[term.semester_year,term.semester_season]);
 const groups=(data?.departments||[]).map(d=>({
  ...d,rows:[...new Set([...(!d.deleted_at?(d.positions??[]):[]),...entries.filter(e=>e.department===d.name).map(e=>e.position)])]
   .map(position=>({department:d.name,position,key:JSON.stringify([d.name,position])})),
 })).filter(d=>d.rows.length>0);
 async function check(next:Entry[]){
  if(!data||busy)return;
  setBusy(true);setError('');setMessage('');
  try{
   const result=await post<any>('admin/semester-roster/preview',{...term,revision:data.revision,entries:next});
   setSubmitted(next);setPreview(result);if(body.current)body.current.scrollTop=0;
  }catch(e:any){setError(e.message);}finally{setBusy(false);}
 }
 function begin(){
  const added=groups.flatMap(group=>group.rows.flatMap(row=>(texts[row.key]||'').split(/[\n、,，;；]+/)
   .map(name=>name.trim()).filter(Boolean)
   .map(name=>({key:browserId(),name,department:row.department,position:row.position}))));
  void check([...entries,...added]);
 }
 function choose(key:string,change:Partial<Entry>){
  setSubmitted(current=>current.map(e=>e.key===key?{...e,...change}:e));
  setPreview((current:any)=>({...current,ready:false,needsCheck:true,items:current.items.map((item:any)=>item.key===key?{...item,...change}:item)}));
 }
 async function apply(){
  setBusy(true);setError('');
  try{
   const result=await post<any>('admin/semester-roster/apply',{...term,revision:preview.revision,entries:submitted});
   await load();setMessage(`已保存 ${result.assigned} 条任职，新增 ${result.created.length} 个账号。${result.created.length?'新账号初始密码为 12345。':''}`);saved?.();
  }catch(e:any){setError(e.message);}finally{setBusy(false);}
 }
 return <div className="semester-roster">
  <div className="roster-toolbar">
   <label>年份<input aria-label="任职年份" type="number" min={1900} max={2199} value={year} disabled={busy}
    onChange={e=>setYear(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur();}} onBlur={()=>{
     const next=Number(year);
     if(!/^\d{4}$/.test(year)||next<1900||next>2199){setYear(String(term.semester_year));return;}
     if(next!==term.semester_year){setMessage('');setTerm({...term,semester_year:next});}
    }}/></label>
   <label>学期<select aria-label="任职学期" disabled={busy} value={term.semester_season} onChange={e=>{setMessage('');setTerm(current=>({...current,semester_season:e.target.value}));}}><option value="spring">春季</option><option value="autumn">秋季</option></select></label>
   <strong>{semesterLabel(term)}</strong><button type="button" className="btn btn-quiet" disabled={busy} onClick={()=>void load()}>重新加载</button>
  </div>
  <p className="muted roster-hint">{preview?'有同名人员时，请核对任职历史与账号。':'多人姓名用顿号或换行分隔。确认后更新所选学期的整张任职表。'}</p>
  {error&&<p role="alert" className="error-box">{error}</p>}{message&&<p role="status" className="roster-message">{message}</p>}
  <div className="roster-body" ref={body} tabIndex={0} aria-label={preview?'任职确认列表':'学期任职表内容'}>
   {data&&!preview&&!groups.length&&<p className="muted">本学期还没有可安排的职务，请先在部门与职务管理中为部门选择职务。</p>}
   {data&&!preview&&groups.length>0&&<table className="roster-table">
    <colgroup><col className="roster-department-col"/><col className="roster-position-col"/><col/></colgroup>
    <thead><tr><th scope="col">部门</th><th scope="col">职位</th><th scope="col">任职人员</th></tr></thead>
    {groups.map(group=><tbody key={group.id}>{group.rows.map((row,index)=><tr key={row.key}>
     {index===0&&<th scope="rowgroup" rowSpan={group.rows.length} className="roster-department-name">{group.name}{group.deleted_at&&<small>已撤销</small>}</th>}
     <th scope="row" className="roster-position-name">{row.position}</th>
     <td><div className="roster-members">{entries.filter(e=>e.department===row.department&&e.position===row.position).map(entry=><span key={entry.key}>{entry.name}
      <small>{entry.username?`账号：${entry.username}`:'未开通账号'}</small>
      <button type="button" aria-label={`移除${entry.name}的${row.position}任职`} disabled={busy} onClick={()=>setEntries(current=>current.filter(x=>x.key!==entry.key))}>×</button>
     </span>)}</div>
     {!group.deleted_at&&<textarea rows={1} aria-label={`${row.department}${row.position}新增人员`} value={texts[row.key]||''}
      onChange={e=>setTexts({...texts,[row.key]:e.target.value})} placeholder="填写姓名" disabled={busy}/>}</td>
    </tr>)}</tbody>)}
   </table>}
   {preview&&<div className="roster-preview">
    {preview.items.map((item:any)=>{
     const choice=submitted.find(entry=>entry.key===item.key);
     return <div className="roster-match" key={item.key}><div><strong>{item.name}</strong><small>{item.department} · {item.position}</small></div><div>
      {item.issue&&<p className="error-box">{item.issue}</p>}
      {item.candidates.length>0&&<label>对应人员<select disabled={busy} value={choice?.choice||choice?.person_id||item.person_id||''} onChange={e=>choose(item.key,{choice:e.target.value,person_id:undefined,username:undefined})}>
       <option value="">请选择具体人员</option>{item.candidates.map((p:any)=><option key={p.id} value={p.id}>{p.display_name} · {p.username?`账号 ${p.username}`:'无账号档案'} · {p.appointments.slice(0,3).map((a:any)=>`${semesterLabel(a)} ${a.department}${a.position}`).join('；')||'无任职记录'}</option>)}
       <option value="new">新建同名人员</option></select></label>}
      {(choice?.choice==='new'||item.needsAccount)&&<label>新账号用户名<input disabled={busy} value={choice?.username??item.username??item.name} onChange={e=>choose(item.key,{username:e.target.value})}/></label>}
      {!item.issue&&<small>{item.create?'将新建账号':item.needsAccount?'将为已有档案开通账号':'关联已有账号'}</small>}
     </div></div>;
    })}
    {preview.removed.length>0&&<div className="roster-removals"><strong>将移除 {preview.removed.length} 条所选学期任职</strong><ul>{preview.removed.map((row:any)=><li key={row.id}>{row.name} · {row.department} · {row.position}</li>)}</ul></div>}
   </div>}
   {busy&&!data&&<p role="status" className="muted">正在加载任职表…</p>}
  </div>
  {(data||preview)&&<footer className="roster-footer">
   <div className="button-group">{preview?<><button type="button" className="btn btn-quiet" disabled={busy} onClick={()=>{setPreview(undefined);if(body.current)body.current.scrollTop=0;}}>返回填表</button>
    {(!preview.ready||preview.needsCheck)?<button type="button" className="btn btn-primary" disabled={busy} onClick={()=>void check(submitted)}>重新核对</button>:
     <button type="button" className="btn btn-primary" disabled={busy} onClick={()=>void apply()}>确认保存所选学期任职表</button>}</>:
    <button type="button" className="btn btn-primary" disabled={busy} onClick={begin}>预览账号匹配与任职变更</button>}
   </div>
  </footer>}
 </div>;
}
