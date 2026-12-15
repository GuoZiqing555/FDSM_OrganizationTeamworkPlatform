'use client';

import {useState} from 'react';
import {Search} from 'lucide-react';
import type {PermissionTier,PermissionTierOption} from '../../../../packages/organization-permissions/types';
import {permissionTierLabel} from '@/lib/organization-permissions';
import {ChoiceChips} from './feature-tag-picker';

export type Policy={mode:'public'|'authenticated'|'restricted';departments:string[];account_ids:string[];position_ids?:string[];minimum?:PermissionTier};
export type PermissionPerson={id:string;name:string;username:string;department?:string|null};
export type ResourceOptions={people:PermissionPerson[];departments:string[];positions:{id:string;name:string}[];tiers:PermissionTierOption[]};

export function PermissionPeople({label,people,value,onChange,disabled=false}:{
 label:string;people:PermissionPerson[];value:string[];onChange:(value:string[])=>void;disabled?:boolean;
}){
 const [search,setSearch]=useState(''),[selectedOnly,setSelectedOnly]=useState(false);
 const keyword=search.trim().toLocaleLowerCase();
 const names=new Set(people.map(person=>person.id));
 const visible=people.filter(person=>(!selectedOnly||value.includes(person.id))&&
  [person.name,person.department,person.username].join(' ').toLocaleLowerCase().includes(keyword));
 const unavailable=value.filter(id=>!names.has(id)).length;
 return <div className="permission-person-picker">
  <div className="permission-picker-head"><strong>指定人员</strong>
   <button type="button" className="permission-selected-filter" disabled={disabled} aria-pressed={selectedOnly} onClick={()=>setSelectedOnly(current=>!current)}>已选 {value.length} 人</button></div>
  <div className="permission-search"><Search size={15} aria-hidden="true"/>
   <input type="search" aria-label={label+'搜索人员'} placeholder="搜索姓名、部门或用户名" value={search} onChange={event=>setSearch(event.target.value)}/>
  </div>
  <div className="permission-people" role="group" aria-label={label+'人员'}>
   {visible.map(person=><label key={person.id}>
    <input type="checkbox" disabled={disabled} checked={value.includes(person.id)}
     onChange={event=>onChange(event.target.checked?[...value,person.id]:value.filter(id=>id!==person.id))}/>
    <span><strong>{person.name}</strong><small>{[person.department,person.username].filter(Boolean).join(' · ')}</small></span>
   </label>)}
   {!visible.length&&<p className="muted">{selectedOnly?'还没有选中符合条件的人员':'没有符合条件的人员'}</p>}
  </div>
  {unavailable>0&&<div className="permission-unavailable"><span>{unavailable} 个已选账号不可用</span>
   {!disabled&&<button type="button" className="text-link" onClick={()=>onChange(value.filter(id=>names.has(id)))}>清除</button>}
  </div>}
 </div>;
}

export function PermissionScope({title,value,onChange,options,disabled,edit=false,publicView=false,allowPublicEdit=false}:{
 title:string;value:Policy;onChange:(policy:Policy)=>void;options:ResourceOptions;disabled:boolean;edit?:boolean;publicView?:boolean;allowPublicEdit?:boolean;
}){
 const minimum=value.minimum??'admin';
 const defaultMinimum=options.tiers.filter(tier=>['admin','full','standard'].includes(tier.id)).at(-1)?.id??'standard';
 const modes=[...(!edit||publicView||allowPublicEdit?[{mode:'public' as const,label:'包含未登录用户'}]:[]),
  {mode:'authenticated' as const,label:'所有已登录用户'},
  {mode:'restricted' as const,label:'已登录中的指定范围'}];
 return <section className="permission-section" aria-label={title}>
  <fieldset disabled={disabled}><div className="permission-modes" role="group" aria-label={title}>
   {modes.map(({mode,label})=><label key={mode}><input type="radio" name={title} checked={value.mode===mode} onChange={()=>onChange({...value,mode,...(mode==='restricted'?{minimum:value.minimum??defaultMinimum}:{})})}/>{label}</label>)}
  </div>
  {value.mode==='restricted'&&<div className="permission-choices">
   <label className="permission-tier-control">权限等级
    <select aria-label={title+'权限等级'} value={minimum} onChange={event=>onChange({...value,minimum:event.target.value as PermissionTier})}>
     {!options.tiers.some(tier=>tier.id===minimum)&&<option value={minimum}>{permissionTierLabel(minimum)}</option>}
     {options.tiers.map(tier=><option key={tier.id} value={tier.id}>{permissionTierLabel(tier.id,tier.rank)}及以上</option>)}
    </select>
   </label>
   <div className="permission-whitelist" role="group" aria-label="白名单">
    <div className="permission-whitelist-title">白名单</div>
   {(options.departments.length>0||value.departments.length>0)&&<div><strong>本学期部门</strong>
    <ChoiceChips label={title+'部门'} choices={[...new Set([...options.departments,...value.departments])].map(name=>({id:name,name}))}
     value={value.departments} onChange={departments=>onChange({...value,departments})}/>
   </div>}
   {(options.positions.length>0||!!value.position_ids?.length)&&<div><strong>本学期职务</strong>
    <ChoiceChips label={title+'职务'} choices={[...options.positions,...(value.position_ids??[])
     .filter(id=>!options.positions.some(position=>position.id===id)).map(id=>({id,name:'不可用职务'}))]}
     value={value.position_ids??[]} onChange={position_ids=>onChange({...value,position_ids})}/>
   </div>}
   {!!options.people.length&&<PermissionPeople label={title} people={options.people} value={value.account_ids} onChange={account_ids=>onChange({...value,account_ids})}/>}
   </div>
  </div>}
  </fieldset>
 </section>;
}
