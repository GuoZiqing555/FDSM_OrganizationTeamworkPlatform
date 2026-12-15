'use client';
import {useState} from 'react';
import {ChevronLeft, ChevronRight} from 'lucide-react';
import {personAppointments} from '@/lib/assignee-filter';
import {AssigneePanel} from './assignee-picker';

type Person = {id:string; display_name:string; username?:string; role:string; identity?:string; org_unit?:string};
type Props = {
 people:Person[]; value:string[]; onChange:(ids:string[])=>void;
 onSubmit:()=>void; onClose:()=>void; busy:boolean; error:string;
};

export function ReviewRecipientPicker({people,value,onChange,onSubmit,onClose,busy,error}:Props) {
 const [all,setAll] = useState(false);
 const candidates = people.filter(person=>person.role!=='guest' && !!person.role);
 const byPosition = candidates.map(person=>{
  const appointments=personAppointments(person,true);
  const roles:string[]=appointments.length?appointments.map((a:any)=>a.position):[person.identity||'成员'];
  return {...person,roles:roles.filter(Boolean)};
 });
 const groups=[...new Set(byPosition.flatMap(person=>person.roles))].map(title=>({title,positions:[title]}));
 const selected = candidates.filter(person=>value.includes(person.id));

 return <div className="review-picker">
  {all?<div className="review-picker-all">
   <button type="button" className="btn btn-quiet btn-small" disabled={busy} onClick={()=>setAll(false)}><ChevronLeft size={15}/>按职务查看</button>
   <AssigneePanel people={candidates} value={value} onChange={onChange} disabled={busy} defaultDepartments={[]}/>
  </div>:<div className="review-picker-groups">
   {groups.map(group=>{
    const rows=byPosition.filter(person=>group.positions.some(position=>person.roles.includes(position)));
    return <section key={group.title} aria-label={group.title}>
     <h3>{group.title}</h3>
     {rows.length?<div className="review-picker-people">{rows.map(person=><label key={person.id}>
      <input type="checkbox" checked={value.includes(person.id)} disabled={busy}
       onChange={event=>onChange(event.target.checked?[...value,person.id]:value.filter(id=>id!==person.id))}/>
      <span><strong>{person.display_name}</strong><small>{[person.org_unit,person.username].filter(Boolean).join(' · ')}</small></span>
     </label>)}</div>:<p className="muted">暂无可选人员</p>}
    </section>;
   })}
  </div>}
  {selected.length>0&&<p className="review-picker-selected">已选 {selected.length} 人 · {selected.map(person=>person.display_name).join('、')}</p>}
  {error&&<p role="alert" className="error-box">{error}</p>}
  <footer>
   <button type="button" className="btn btn-quiet" onClick={onClose} disabled={busy}>取消</button>
   <button type="button" className="btn btn-primary" onClick={onSubmit} disabled={busy||!selected.length}>{busy?'正在送审…':'确认送审'}</button>
   {!all&&<button type="button" className="btn btn-quiet review-picker-other" onClick={()=>setAll(true)} disabled={busy}>全部审核人<ChevronRight size={15}/></button>}
  </footer>
 </div>;
}
