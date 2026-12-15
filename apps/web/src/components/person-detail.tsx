'use client';
import {Region} from './region';
import Link from '@/lib/tenant-navigation';
import {ContactInformation} from './contact-information';
import {useEffect,useState} from 'react';
import {useParams,useRouter} from '@/lib/tenant-navigation';
import {api,patch,remove} from '@/lib/api';
import {Shell,Empty} from './shell';
import {useActor} from '@/lib/use-actor';
import {useFeatures} from '@/lib/features';
import {FeatureTagPicker} from './feature-tag-picker';
import {useDepartments,useDepartmentOptions} from '@/lib/use-departments';
import {currentSemester} from '@/lib/semesters';
import {downloadFile} from './selection';
import {roleIdentity} from '@/lib/identities';
function AppointmentChoices({row,change}:{row:any;change:(key:string,value:string)=>void}){
 const options=useDepartmentOptions(row),positions=options.find(department=>department.name===row.department)?.positions??[];
 return <><label>部门<select value={row.department} onChange={event=>change('department',event.target.value)}><option value="">请选择部门</option>{row.department&&!options.some(option=>option.name===row.department)&&<option>{row.department}</option>}{options.map(option=><option key={option.id}>{option.name}</option>)}</select></label>
  <label>职务<select value={row.position} onChange={event=>change('position',event.target.value)}><option value="">请选择职务</option>{row.position&&!positions.includes(row.position)&&<option>{row.position}</option>}{positions.map(position=><option key={position}>{position}</option>)}</select></label></>;
}
export function PersonDetail(){
 const DEPARTMENTS=useDepartments();
 const {flags,ready}=useFeatures();
 const router=useRouter();
 const {id}=useParams<{id:string}>(),actor=useActor();
 const [person,setPerson]=useState<any>(null),[tags,setTags]=useState<string[]>([]),[history,setHistory]=useState<any[]>([]),[editing,setEditing]=useState(false),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const load=()=>api<any>('directory/'+id).then(p=>{setPerson(p);setTags(p.tags.map((t:any)=>t.name));setHistory(p.appointments);});
 useEffect(()=>{load().catch(e=>setError(e.message));},[id]);
 async function save(kind:'appointments'|'profile-tags'){
  setBusy(true);setError('');try{await patch(`directory/${id}/${kind}`,{expected_version:person.version,...(kind==='appointments'?{appointments:history}:{tags})});await load();if(kind==='appointments')setEditing(false);}catch(e:any){setError(e.message);}finally{setBusy(false);}
 }
 function change(index:number,key:string,value:any){setHistory(rows=>rows.map((a,i)=>i===index?{...a,[key]:value}:a));}
 async function deletePerson(){if(!confirm(`删除“${person.display_name}”的人员档案${person.account_id?'及账号':''}？历史记录仍会保留。`))return;setBusy(true);try{await remove(`people/profiles/${person.id}`);router.push('/directory');}catch(e:any){setError(e.message);}finally{setBusy(false);}}
 return <Shell title={person?.display_name||'人员档案'} breadcrumbs={[{label:'党建管理',href:'/organization'},{label:'人员',href:'/directory'},{label:person?.display_name||'人员档案',href:'/directory/'+id}]}>
 {error&&<div className="error-box" role="alert">{error}</div>}
 {!person?<Empty title={error?'无法加载人员档案':'正在加载人员档案…'}/>:<>
  <section className="person-summary" aria-label="个人资料">
   <span aria-hidden="true">{Array.from(String(person.display_name))[0]}</span>
   <div><h2>{person.display_name}</h2>
    {person.tags.length>0&&<div className="tag-line">{person.tags.map((t:any)=><span className="type-chip" key={t.id}>{t.name}</span>)}</div>}
   </div>
   <div><p>当前部门</p><strong>{person.org_unit||'暂无当前部门'}</strong></div>
   <div><p>当前身份</p><strong>{person.current_appointments.map((a:any)=>a.department+' · '+a.position).join('、')||person.identity||roleIdentity(person.role||'guest')}</strong></div>
   {person.enrollment_year&&<div><p>年级</p><strong>{person.enrollment_year}级</strong></div>}
  </section>
  <div className={`person-history-grid ${person.can_view_contacts?'has-contacts':''}`}>
  <section className="panel"><div className="panel-head"><h3>任职历史</h3><Region name="person.record.actions" items={{
    edit:actor?.role==='admin'&&!editing&&<button className="btn btn-quiet" onClick={()=>setEditing(true)}>编辑任职</button>,
   }}/></div>
   {editing?<><div className="appointment-editor">{history.map((a,index)=><div className="appointment-edit-row" key={index}>
    <label>年份<input type="number" min={1900} max={2199} value={a.semester_year} onChange={e=>change(index,'semester_year',Number(e.target.value))}/></label>
    <label>学期<select value={a.semester_season} onChange={e=>change(index,'semester_season',e.target.value)}><option value="spring">春季</option><option value="autumn">秋季</option></select></label>
    <AppointmentChoices row={a} change={(key,value)=>change(index,key,value)}/>
    <button className="btn btn-quiet" onClick={()=>setHistory(rows=>rows.filter((_,i)=>i!==index))}>移除</button>
   </div>)}</div><div className="button-group"><button className="btn btn-secondary" onClick={()=>setHistory(rows=>[...rows,{...currentSemester(),department:DEPARTMENTS[0]||'',position:''}])}>＋ 添加任职</button><button className="btn btn-primary" disabled={busy} onClick={()=>save('appointments')}>保存任职</button><button className="btn btn-quiet" disabled={busy} onClick={()=>{setHistory(person.appointments);setEditing(false);}}>取消</button></div></>:person.appointments.length?<div className="appointment-list">{person.appointments.map((a:any)=><div className="appointment-row" key={a.id}><strong>{a.semester_label}</strong><span>{a.department}</span><b>{a.position}</b></div>)}</div>:<Empty title="暂无任职记录"/>}
  </section>
  {person.can_view_contacts&&<ContactInformation personId={person.id} admin={actor?.role==='admin'} onSaved={value=>setPerson((current:any)=>({...current,enrollment_year:value.enrollment_year}))}/>}
  </div>
  {person.portfolio.length>0&&<section className="panel person-section"><div className="panel-head"><h3>作品集</h3><Region name="person.record.actions" items={{
    browse:ready&&flags.gallery&&<Link href={'/gallery?person='+person.account_id} className="text-link">查看全部作品 →</Link>,
   }}/></div><div className="list">{person.portfolio.map((item:any)=><div className="list-row" key={item.id}><Link className="row-main" href={(item.event_id?'/events/'+item.event_id:'/projects/'+item.project_id)+'?task='+item.task_id}><strong>{item.entry_name}</strong><small>{item.project_name} · {item.task_name}</small></Link><button className="btn btn-quiet" onClick={()=>downloadFile('media/'+item.id+'/download',item.entry_name).catch(e=>setError(e.message))}>下载</button></div>)}</div></section>}
  {actor?.role==='admin'&&<section className="panel person-section"><h3>特色标签</h3><p className="muted">任职身份按学期记录；技能及志愿者标签可在此设置。</p><FeatureTagPicker value={tags} onChange={setTags} disabled={busy}/><button className="btn btn-secondary" disabled={busy} onClick={()=>save('profile-tags')}>保存标签</button><button className="btn btn-quiet danger-text" disabled={busy} onClick={()=>void deletePerson()}>删除人员</button></section>}
 </>}
 </Shell>;
}
