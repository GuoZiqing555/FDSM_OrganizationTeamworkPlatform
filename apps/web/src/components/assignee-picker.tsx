'use client';
import * as React from 'react';
import {SlidersHorizontal,X} from 'lucide-react';
import Link from '@/lib/tenant-navigation';
import {appointmentPositions,filterAssignees,personAppointments} from '@/lib/assignee-filter';
export function AssigneePanel({people,value,onChange,onDone,disabled=false,defaultDepartments=[],single=false,phoneLabel}:{people:any[];value:string[];onChange:(ids:string[])=>void;onDone?:()=>void;disabled?:boolean;defaultDepartments?:string[];single?:boolean;phoneLabel?:string}){
 const [search,setSearch]=React.useState(''),[tags,setTags]=React.useState<string[]>([]),[positions,setPositions]=React.useState<string[]>([]),[currentOnly,setCurrentOnly]=React.useState(true),[departments,setDepartments]=React.useState<string[]>([]);
 const [includeSelected,setIncludeSelected]=React.useState(true);
 const [filtersOpen,setFiltersOpen]=React.useState(false);
 const initialized=React.useRef(false);
 React.useEffect(()=>{if(!initialized.current&&people.length){initialized.current=true;setDepartments(defaultDepartments.filter(d=>people.some(p=>personAppointments(p,true).some((a:any)=>a.department===d))));}},[people,defaultDepartments]);
 const options=[...new Set<string>([...defaultDepartments,...people.flatMap(p=>personAppointments(p,currentOnly).map((a:any)=>a.department))])];
 const tagOptions=[...new Set<string>(people.flatMap(p=>p.tags||[]))],positionOptions=appointmentPositions(people,currentOnly);
 const filtered=filterAssignees(people,currentOnly,departments,tags,search,positions);
 const matching=new Set(filtered.map(person=>person.id));
 const selected=new Set(value);
 const visible=includeSelected&&!(phoneLabel&&search.trim())?people.filter(person=>matching.has(person.id)||selected.has(person.id)):filtered;
 const filterCount=departments.length+positions.length+tags.length+Number(currentOnly);
 const toggle=(values:string[],v:string,checked:boolean)=>checked?[...values,v]:values.filter(x=>x!==v);
 return <div className="task-assignee-panel">
  {phoneLabel?<div className="phone-people-search">
   <input type="search" aria-label={'搜索'+phoneLabel} value={search} onChange={e=>setSearch(e.target.value)} placeholder="搜索姓名或账号"/>
   <button type="button" aria-expanded={filtersOpen} onClick={()=>setFiltersOpen(!filtersOpen)}>
    <SlidersHorizontal size={16}/>{filtersOpen?'收起':'筛选'}{filterCount>0&&<b>{filterCount}</b>}
   </button>
  </div>:<input aria-label="搜索负责人" value={search} onChange={e=>setSearch(e.target.value)} placeholder="搜索名称"/>}
  {(!phoneLabel||filtersOpen)&&<div className="assignee-filter-area"><div className="assignee-filter-toggles"><label className="check-inline assignee-current"><input type="checkbox" checked={currentOnly} onChange={e=>setCurrentOnly(e.target.checked)}/>本学期在职人员</label><label className="check-inline" title="在筛选结果中保留已选负责人"><input type="checkbox" checked={includeSelected} onChange={e=>setIncludeSelected(e.target.checked)}/>已选</label></div>
   <div className="filter-tags" aria-label="部门筛选"><span>部门</span>{options.map(name=><label className="check-inline" key={name}><input type="checkbox" checked={departments.includes(name)} onChange={e=>setDepartments(toggle(departments,name,e.target.checked))}/>{name}</label>)}</div>
   {positionOptions.length>0&&<div className="filter-tags" aria-label="职位筛选"><span>职位</span>{positionOptions.map(position=><label className="check-inline" key={position}><input type="checkbox" checked={positions.includes(position)} onChange={e=>setPositions(toggle(positions,position,e.target.checked))}/>{position}</label>)}</div>}
   {tagOptions.length>0&&<div className="filter-tags" aria-label="特长标签筛选"><span>标签</span>{tagOptions.map(tag=><label className="check-inline" key={tag}><input type="checkbox" checked={tags.includes(tag)} onChange={e=>setTags(toggle(tags,tag,e.target.checked))}/>{tag}</label>)}</div>}
  </div>}
  {phoneLabel&&!!value.length&&<div className="phone-selected" aria-label={'已选'+phoneLabel}>
   {value.map(id=>{
    const person=people.find(p=>p.id===id),name=person?.display_name||'账号不可用';
    return <span key={id}>
     {person?.person_id?<Link href={'/people/'+person.person_id}>{name}</Link>:<span>{name}</span>}
     {!single&&<button type="button" aria-label={'移除'+name} onClick={()=>onChange(toggle(value,id,false))}><X size={15}/></button>}
    </span>;
   })}
  </div>}
  <div className="assignee-list-caption"><span>{phoneLabel?visible.length+' 人':visible.length+' 人符合筛选 · 已关联 '+value.length+' 人'}</span><button type="button" onClick={()=>{setSearch('');setTags([]);setPositions([]);setDepartments([]);setCurrentOnly(false);}}>显示全部人员</button></div>
  <div className="picker-options" aria-label="可负责人">{visible.map(person=>{
   const appointments=personAppointments(person,currentOnly);
   const history=appointments.length||!selected.has(person.id)?appointments:personAppointments(person,false);
   const details=[...new Set<string>(history.map((entry:any)=>entry.department).filter(Boolean)),[...new Set(history.map((entry:any)=>entry.position))].filter(Boolean).join('、'),person.username].filter(Boolean).join(' · ');
   return <label className="check-inline" key={person.id} data-selected={selected.has(person.id)||undefined}><input type={single?'radio':'checkbox'} aria-label={'关联'+person.display_name+'（'+(person.username||'未设账号')+'）'} disabled={disabled} checked={selected.has(person.id)} onChange={e=>onChange(single?[person.id]:toggle(value,person.id,e.target.checked))}/><span className="assignee-person"><strong>{person.display_name}</strong><small>{details}</small></span></label>;
  })}{!visible.length&&<p className="muted">暂无符合条件的人员，可以调整上方筛选。</p>}</div>
  {onDone&&<button type="button" className="btn btn-primary" onClick={onDone}>完成{phoneLabel&&value.length>0?'（'+value.length+'）':''}</button>}
 </div>;
}
