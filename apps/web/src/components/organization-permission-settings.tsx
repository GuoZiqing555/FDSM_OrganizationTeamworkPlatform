'use client';

import {useEffect,useRef,useState} from 'react';
import {ChevronDown,ShieldCheck,ShieldOff} from 'lucide-react';
import {api,patch} from '@/lib/api';
import {permissionTierLabel} from '@/lib/organization-permissions';
import type {PermissionAudience,PermissionDefinition,PermissionRule,PermissionTier,PermissionTierOption} from '../../../../packages/organization-permissions/types';
import {ChoiceChips} from './feature-tag-picker';
import {PermissionPeople,type PermissionPerson} from './permission-scope';
import {PermissionPopup} from './permission-popup';
import {createSerialAutosave} from '@/lib/serial-autosave';

type FunctionItem=Pick<PermissionDefinition,'id'|'name'|'minimum'|'detail'|'ownerLabel'>;
type Options={departments:{id:string;name:string}[];positions:{id:string;name:string}[];people:PermissionPerson[]};
type Structure={term:{semester_year:number;semester_season:string};revision:number;rules:Record<string,PermissionRule>;
 tiers:PermissionTierOption[];groups:{label:string;functions:FunctionItem[]}[];options:Options};
type ListKind='allow'|'deny';
const tierOrder:PermissionTier[]=['admin','full','standard','basic','restricted'];
function audience(rule:PermissionRule|undefined,key:ListKind,withOwner=false):PermissionAudience{
 const list=rule?.[key];
 return {
  department_ids:list?.department_ids??(key==='allow'?rule?.department_ids??[]:[]),
  position_ids:list?.position_ids??[],account_ids:list?.account_ids??[],
  ...(key==='allow'&&withOwner?{uploader:list?.uploader??true}:{})
 };
}
const count=(list:PermissionAudience)=>list.department_ids.length+list.position_ids.length+list.account_ids.length+Number(!!list.uploader);
function baseTier(item:FunctionItem,rule:PermissionRule|undefined,tiers:PermissionTierOption[]){
 if(rule?.mode==='tier')return rule.minimum!;
 if(rule?.mode==='admins'||rule?.mode==='departments')return 'admin';
 if(rule?.mode==='members'||rule?.mode==='everyone')return 'restricted';
 return tiers.filter(tier=>tierOrder.indexOf(tier.id)<=tierOrder.indexOf(item.minimum)).at(-1)?.id??'admin';
}

export function OrganizationPermissionSettings(){
 const [data,setData]=useState<Structure>(),[rules,setRules]=useState<Record<string,PermissionRule>>({});
 const [lists,setLists]=useState<{item:FunctionItem;kind:ListKind}>(),[busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const server=useRef<Structure|undefined>(undefined),draft=useRef<Record<string,PermissionRule>>({}),saved=useRef(draft.current);
 useEffect(()=>{
  const abort=new AbortController();
  api<Structure>('admin/organization-permissions',{signal:abort.signal}).then(value=>{
   if(!abort.signal.aborted){server.current=value;draft.current=value.rules;saved.current=value.rules;setData(value);setRules(value.rules);}
  }).catch(problem=>{if(!abort.signal.aborted)setError(problem.message);});
  return()=>abort.abort();
 },[]);
 const flush=useRef<ReturnType<typeof createSerialAutosave<Record<string,PermissionRule>>>|undefined>(undefined);
 flush.current??=createSerialAutosave({
  read:()=>draft.current,dirty:()=>draft.current!==saved.current,valid:()=>!!server.current,
  persist:async rules=>{
   const before=server.current!;
   const changes=Object.fromEntries(Object.entries(rules).filter(([id,rule])=>rule!==saved.current[id]));
   const value=await patch<Pick<Structure,'revision'|'rules'|'tiers'>>('admin/organization-permissions',{...before.term,changes});
   server.current={...before,...value};
   if(draft.current===rules){
    draft.current=value.rules;saved.current=value.rules;setRules(value.rules);
   }else{
    saved.current=rules;
   }
   setData(server.current);
  }
 });
 async function save(){
  setBusy(true);setError('');
  try{await flush.current!();}
  catch(problem){setError((problem as Error).message);}
  finally{setBusy(false);}
 }
 function update(id:string,rule:PermissionRule){
  draft.current={...draft.current,[id]:rule};
  setRules(draft.current);void save();
 }
 return <>
  <div className="organization-permission-settings">
   {error&&<p role="alert" className="error-box">{error} <button type="button" className="btn btn-small btn-quiet" onClick={()=>void save()}>重试</button></p>}
   {data&&<>
    <div className="structure-toolbar"><strong>{data.term.semester_year}年{data.term.semester_season==='spring'?'春季':'秋季'}学期</strong>
     <span className="permission-saving muted" role="status">{busy?'保存中…':''}</span></div>
    {data.groups.map(group=><section className="panel" key={group.functions[0].id}><div className="panel-head"><h2>{group.label}</h2></div>
     {group.functions.map(item=>{
      const rule=rules[item.id],minimum=baseTier(item,rule,data.tiers);
      return <div className="organization-permission-rule" key={item.id}>
       <div><strong>{item.name}</strong>{item.detail&&<p className="muted">{item.detail}</p>}
       </div>
       <div className="organization-permission-actions">
        <div className="settings-select"><select aria-label={item.name+'最低权限'} value={rule?.mode==='tier'?minimum:''}
         onChange={event=>update(item.id,{mode:'tier',minimum:event.target.value as PermissionTier,allow:audience(rule,'allow',!!item.ownerLabel),deny:audience(rule,'deny')})}>
         <option value="" disabled hidden>{permissionTierLabel(minimum,data.tiers.find(tier=>tier.id===minimum)?.rank)}及以上</option>
         {!data.tiers.some(tier=>tier.id===minimum)&&<option value={minimum} disabled>{permissionTierLabel(minimum)}（已停用）</option>}
         {data.tiers.map(tier=><option key={tier.id} value={tier.id}>{permissionTierLabel(tier.id,tier.rank)}及以上</option>)}
        </select><ChevronDown size={15} aria-hidden="true"/></div>
        <div className="organization-permission-lists">
         <button type="button" onClick={()=>setLists({item,kind:'allow'})} aria-label={item.name+'白名单'}><ShieldCheck size={15}/>白名单 <span>{count(audience(rule,'allow',!!item.ownerLabel))}</span></button>
         <button type="button" onClick={()=>setLists({item,kind:'deny'})} aria-label={item.name+'黑名单'}><ShieldOff size={15}/>黑名单 <span>{count(audience(rule,'deny'))}</span></button>
        </div>
       </div>
      </div>;
     })}
    </section>)}
   </>}
  </div>
  {data&&lists&&<AudienceEditor item={lists.item} rule={rules[lists.item.id]} start={lists.kind} options={data.options} close={()=>setLists(undefined)}
   apply={(allow,deny)=>{
    const item=lists.item,minimum=baseTier(item,rules[item.id],data.tiers);
    update(item.id,{mode:'tier',minimum,allow,deny});setLists(undefined);
   }}/>}
 </>;
}

function AudienceEditor({item,rule,start,options,apply,close}:{
 item:FunctionItem;rule:PermissionRule|undefined;start:ListKind;options:Options;
 apply:(allow:PermissionAudience,deny:PermissionAudience)=>void;close:()=>void;
}){
 const [tab,setTab]=useState(start),[draft,setDraft]=useState({allow:audience(rule,'allow',!!item.ownerLabel),deny:audience(rule,'deny')});
 const value=draft[tab],label=tab==='allow'?'白名单':'黑名单';
 const change=(patch:Partial<PermissionAudience>)=>setDraft(current=>({...current,[tab]:{...current[tab],...patch}}));
 return <PermissionPopup title={item.name} description={item.detail} close={close}
  footer={<><button type="button" className="btn btn-quiet" onClick={close}>取消</button>
   <button type="button" className="btn btn-primary" onClick={()=>apply(draft.allow,draft.deny)}>完成</button></>}>
  <div className="permission-switcher" role="group" aria-label="选择名单">
   <button type="button" aria-pressed={tab==='allow'} onClick={()=>setTab('allow')}><ShieldCheck size={16}/>白名单</button>
   <button type="button" aria-pressed={tab==='deny'} onClick={()=>setTab('deny')}><ShieldOff size={16}/>黑名单</button>
  </div>
  <div className="permission-choices permission-audience">
   {tab==='allow'&&item.ownerLabel&&<label className="permission-uploader"><input type="checkbox" checked={value.uploader!==false} onChange={event=>change({uploader:event.target.checked})}/>
    <strong>{item.ownerLabel}</strong></label>}
   <div><strong>本学期部门</strong><ChoiceChips label={label+'部门'} choices={options.departments} value={value.department_ids} onChange={department_ids=>change({department_ids})}/></div>
   <div><strong>本学期职务</strong><ChoiceChips label={label+'职务'} choices={options.positions} value={value.position_ids} onChange={position_ids=>change({position_ids})}/></div>
   <PermissionPeople key={tab} label={label} people={options.people} value={value.account_ids} onChange={account_ids=>change({account_ids})}/>
  </div>
 </PermissionPopup>;
}
