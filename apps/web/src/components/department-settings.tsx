'use client';
import {Region} from '@/components/region';
import {browserId} from '@/lib/browser-id';

import {createSerialAutosave} from '@/lib/serial-autosave';
import {useRef,useEffect,useLayoutEffect,useState} from 'react';
import Link from '@/lib/tenant-navigation';
import {ChevronDown,ChevronLeft,ChevronRight,Plus,X} from 'lucide-react';
import {api,patch} from '@/lib/api';
import {currentSemester,semesterRank as rank} from '@/lib/semesters';
import {permissionTierLabel} from '@/lib/organization-permissions';
import {ChoiceChips} from './feature-tag-picker';
import type {PermissionTier,PermissionTierOption} from '../../../../packages/organization-permissions/types';

type Term={semester_year:number;semester_season:'spring'|'autumn'};
type Position={id:string;name:string;tier:PermissionTier;protected?:boolean;lockedTier?:boolean};
type Department={id:string;name:string;all_projects:boolean;position_ids:string[];deleted_at?:string|null;version:number};
type Structure=Term&{departments:Department[];positions:Position[];tiers:PermissionTierOption[];revision:string;current:Term};
const label=(term:Term)=>term.semester_year+'年'+(term.semester_season==='spring'?'春季':'秋季')+'学期';

export function DepartmentSettings(){
 const [term,setTerm]=useState<Term>(()=>currentSemester() as Term),[data,setData]=useState<Structure>(),[saved,setSaved]=useState<Structure>();
 const [deptName,setDeptName]=useState(''),[positionName,setPositionName]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
 const dirty=!!data&&data!==saved;
 const draft=useRef<Structure|undefined>(undefined),committed=useRef<Structure|undefined>(undefined);
 const composing=useRef(false);
 const [flush]=useState(()=>createSerialAutosave<Structure>({
  read:()=>draft.current!,
  dirty:()=>!!draft.current&&draft.current!==committed.current,
  valid:()=>!composing.current,
  persist:async snapshot=>{
   const result=await patch<Structure>('admin/semester-structure',{...snapshot,revision:committed.current!.revision});
   committed.current=result;setSaved(result);
   if(draft.current===snapshot){draft.current=result;setData(result);}
   if(rank(result)===rank(result.current))window.dispatchEvent(new Event('departments-changed'));
  }
 }));
 useLayoutEffect(()=>{draft.current=data;},[data]);
 useEffect(()=>{
  if(!dirty)return;
  setMessage('');setError('');
  const timer=setTimeout(()=>void save(),550);
  return ()=>clearTimeout(timer);
 },[data]);
 useEffect(()=>{
  const warn=(event:BeforeUnloadEvent)=>{if(draft.current!==committed.current){event.preventDefault();event.returnValue=true;}};
  window.addEventListener('beforeunload',warn);
  return ()=>{window.removeEventListener('beforeunload',warn);if(draft.current!==committed.current)void flush().catch(()=>{});};
 },[]);
 useEffect(()=>{
  const request=new AbortController();
  committed.current=undefined;setSaved(undefined);setData(undefined);setError('');setMessage('');setDeptName('');setPositionName('');
  api<Structure>('admin/semester-structure?semester_year='+term.semester_year+'&semester_season='+term.semester_season,{signal:request.signal})
   .then(value=>{if(!request.signal.aborted){committed.current=value;setData(value);setSaved(value);}})
   .catch(problem=>{if(!request.signal.aborted)setError(problem.message);});
  return()=>request.abort();
 },[term.semester_year,term.semester_season]);
 const current=(data?.current??currentSemester()) as Term,relative=rank(term)-rank(current);
 async function shift(offset:number){
  if(dirty&&!await save())return;
  const next=rank(term)+offset;
  setTerm({semester_year:Math.floor(next/2),semester_season:next%2?'autumn':'spring'});
 }
 function changeDepartment(id:string,change:Partial<Department>){
  setData(value=>value&&({...value,departments:value.departments.map(row=>row.id===id?{...row,...change}:row)}));
 }
 function changePosition(id:string,change:Partial<Position>){
  setData(value=>value&&({...value,positions:value.positions.map(row=>row.id===id?{...row,...change}:row)}));
 }
 function addDepartment(){
  const name=deptName.trim();if(!name)return;
  setData(value=>value&&({...value,departments:[...value.departments,{id:browserId(),name,all_projects:false,position_ids:[],version:0}]}));
  setDeptName('');
 }
 function addPosition(){
  const name=positionName.trim();if(!name)return;
  setData(value=>value&&({...value,positions:[...value.positions,{id:browserId(),name,tier:value.tiers.some(option=>option.id==='basic')?'basic':'restricted'}]}));setPositionName('');
 }
 function removePosition(id:string){
  setData(value=>value&&({...value,positions:value.positions.filter(row=>row.id!==id),
   departments:value.departments.map(row=>({...row,position_ids:row.position_ids.filter(item=>item!==id)}))}));
 }
 async function save(){
  setBusy(true);setError('');
  try{const ok=await flush();if(ok)setMessage('已自动保存');return ok;}
  catch(problem){setError((problem as Error).message);return false;}
  finally{setBusy(false);}
 }
 function purge(row:Department){
  if(!row.deleted_at||!confirm('永久删除「'+row.name+'」？删除后无法恢复。'))return;
  setData(value=>value&&({...value,departments:value.departments.filter(item=>item.id!==row.id)}));
 }

 return <div className="semester-structure">
  <div className="structure-toolbar">
   <div className="structure-term"><button type="button" className="icon-button" aria-label="上一个学期" disabled={busy||rank(term)<=3800} onClick={()=>shift(-1)}><ChevronLeft size={17}/></button>
    <div><strong>{label(term)}</strong><small>{relative<0?'历史学期':relative===0?'当前及未来学期':'下一学期'}</small></div>
    <button type="button" className="icon-button" aria-label="下一个学期" disabled={busy||relative>=1} onClick={()=>shift(1)}><ChevronRight size={17}/></button></div>
   <div className="button-group"><Region name="admin.departments.actions" items={{
    roster:<Link onClick={async e=>{if(dirty){e.preventDefault();const href=e.currentTarget.href;if(await save())window.location.assign(href);}}} className="btn btn-quiet" href={'/admin/roster?year='+term.semester_year+'&season='+term.semester_season}>学期任职表</Link>,
    save:<span role="status" className="muted">{busy?'保存中…':error?'未保存':dirty?'等待保存…':message}</span>,
   }}/></div>
  </div>
  {error&&<p role="alert" className="error-box">{error} {dirty&&<><button type="button" className="btn btn-quiet" onClick={()=>void save()}>重试</button><button type="button" className="btn btn-quiet" onClick={()=>{setData(saved);setError('');}}>放弃未保存的修改</button></>}</p>}
  {!data&&!error&&<p className="muted" role="status">正在读取学期架构…</p>}
  {data&&<fieldset onCompositionStart={()=>{composing.current=true;}} onCompositionEnd={()=>{composing.current=false;if(dirty)setData(value=>value&&({...value}));}}
    onBlur={e=>{if(dirty&&!composing.current&&!e.currentTarget.contains(e.relatedTarget))void save();}} className="structure-fields">
   <div className="structure-columns">
    <section className="panel"><div className="panel-head"><h2>现存部门</h2></div>
     {data.departments.filter(row=>!row.deleted_at).map(row=><details key={row.id} className="structure-department">
      <summary><ChevronRight size={15} aria-hidden="true"/><strong>{row.name||'未命名部门'}</strong><small>{row.position_ids.length} 个职务</small></summary>
      <div className="structure-department-body">
       <label>部门名称<input value={row.name} maxLength={40} onChange={e=>changeDepartment(row.id,{name:e.target.value})}/></label>
       <label className="check-inline"><input type="checkbox" checked={row.all_projects} onChange={e=>changeDepartment(row.id,{all_projects:e.target.checked})}/>关联所有项目</label>
       <ChoiceChips label={row.name+'的职务'} choices={data.positions} value={row.position_ids} disabled={busy} onChange={position_ids=>changeDepartment(row.id,{position_ids})}/>
       <button type="button" className="btn btn-quiet btn-small danger-text structure-remove" onClick={()=>changeDepartment(row.id,{deleted_at:new Date().toISOString()})}>撤销部门</button>
      </div>
     </details>)}
    </section>
    <div className="structure-side">
     <section className="panel"><div className="panel-head"><h2>新增部门</h2></div><form className="structure-add" onSubmit={e=>{e.preventDefault();addDepartment();}}>
       <input aria-label="新部门名称" placeholder="部门名称" value={deptName} maxLength={40} onChange={e=>setDeptName(e.target.value)} required/>
       <button className="btn btn-secondary" type="submit" disabled={!deptName.trim()}><Plus size={15}/>添加</button>
     </form></section>
     <section className="panel"><div className="panel-head"><h2>职务管理</h2></div>
      <form className="structure-add" onSubmit={e=>{e.preventDefault();addPosition();}}>
       <input aria-label="新职务名称" placeholder="职务名称" value={positionName} maxLength={40} onChange={e=>setPositionName(e.target.value)} required/>
       <button className="btn btn-secondary" type="submit" disabled={!positionName.trim()}><Plus size={15}/>添加</button>
      </form>
      <div className="structure-roles"><div className="structure-role-labels" aria-hidden="true"><span>职务名称</span><span>权限等级</span></div>{data.positions.map(position=><div key={position.id} className="structure-role">
       <input readOnly={position.protected} aria-label={position.name+'职务名称'} value={position.name} maxLength={40} onChange={e=>changePosition(position.id,{name:e.target.value})}/>
       <div className="settings-select"><select disabled={position.lockedTier} aria-label={position.name+'权限级别'} value={position.tier} onChange={e=>changePosition(position.id,{tier:e.target.value as PermissionTier})}>
        {!data.tiers.some(tier=>tier.id===position.tier)&&<option value={position.tier} disabled>{permissionTierLabel(position.tier)}（已停用）</option>}
        {data.tiers.map(tier=><option key={tier.id} value={tier.id}>{permissionTierLabel(tier.id,tier.rank)}</option>)}
       </select><ChevronDown size={15} aria-hidden="true"/></div>
       <button type="button" className="icon-button danger-text" disabled={position.protected} aria-label={'移除职务 '+position.name} onClick={()=>removePosition(position.id)}><X size={16}/></button>
      </div>)}</div>
     </section>
    </div>
   </div>
   {data.departments.some(row=>row.deleted_at)&&<section className="panel"><div className="panel-head"><h2>已撤销部门</h2></div>
    {data.departments.filter(row=>row.deleted_at).map(row=><div key={row.id} className="list-row"><strong>{row.name}</strong><div className="button-group">
     <button type="button" className="btn btn-quiet" onClick={()=>changeDepartment(row.id,{deleted_at:null})}>恢复</button>
     <button type="button" className="btn btn-quiet danger-text" disabled={!saved?.departments.some(item=>item.id===row.id&&item.deleted_at)} onClick={()=>purge(row)}>永久删除</button>
    </div></div>)}
   </section>}
  </fieldset>}
 </div>;
}
