'use client';
import {ReactNode,useState,useRef} from 'react';
import {api} from '@/lib/api';
import {useFeatures} from '@/lib/features';
import type {DraftField} from '@/lib/proposal-groups';
import {AssigneePanel} from './assignee-picker';

export function ApprovalInlineField({label,edit,disabled,onSave,children}:{label:string;edit:DraftField;disabled?:boolean;onSave:(edit:DraftField,value:any)=>Promise<void>;children:ReactNode}){
 const [open,setOpen]=useState(false),[value,setValue]=useState<any>(edit.value),[saving,setSaving]=useState(false),[error,setError]=useState(''),[people,setPeople]=useState<any[]>([]),lock=useRef(false);
 const singleDate=useFeatures().flags.workspace_mode==='two_level';
 const field=edit.field,isPeople=field.endsWith('assignee_ids'),isState=field.endsWith('.state')||field.endsWith(':state'),isTime=field==='time_spec'||field.endsWith(':time_spec'),isDeadline=field==='deadline_spec',isLocation=field==='location_spec';
 async function start(){if(disabled)return;setValue(structuredClone(edit.value??''));setError('');setOpen(true);if(isPeople)try{setPeople(await api('directory'));}catch(e:any){setError(e.message);}}
 async function save(next=value){
  if(lock.current)return;
  if(JSON.stringify(next)===JSON.stringify(edit.value)){setOpen(false);return;}
  lock.current=true;setSaving(true);setError('');
  try{await onSave(edit,next);setOpen(false);}catch(e:any){setError(e.message||'暂时无法更新，内容仍保留在这里。');}finally{lock.current=false;setSaving(false);}
 }
 const certainty=(part:any,key:string,clock=false)=><select aria-label={`${key}确定程度`} value={part?.certainty||((part?.value||part?.start)?'confirmed':'unknown')} onChange={e=>{const certainty=e.target.value;setValue({...value,[key]:{...part,certainty,...(certainty==='unknown'?(clock?{start:null,end:null}:{value:null}):{})}});}}><option value="confirmed">已确定</option><option value="tentative">暂定</option><option value="unknown">未定</option></select>;
 const day=(key:string,caption:string)=><label>{caption}<input aria-label={caption} type="date" value={value?.[key]?.value||''} onChange={e=>{const day=e.target.value;setValue({...value,...(isDeadline?{mode:'absolute',effective_date:undefined,certainty:day?'confirmed':'unknown'}:{}),[key]:{value:day||null,certainty:day?(value?.[key]?.certainty==='tentative'?'tentative':'confirmed'):'unknown'}});}}/>{certainty(value?.[key],key)}</label>;
 const controls=isPeople?<AssigneePanel people={people} value={value||[]} onChange={setValue} onDone={()=>void save()} disabled={saving}/>:
 isState?<select autoFocus aria-label={label} value={value} onChange={e=>{setValue(e.target.value);void save(e.target.value);}}>{Object.entries({todo:'待办',in_progress:'正在进行',done:'已完成',not_needed:'暂不考虑'}).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select>:
 field==='semester_season'?<select autoFocus aria-label={label} value={value} onChange={e=>{setValue(e.target.value);void save(e.target.value);}}><option value="spring">春季</option><option value="autumn">秋季</option></select>:
 isTime||isDeadline?<span className="approval-inline-dates">
 {isDeadline&&<label>截止方式<select aria-label="截止方式" value={value?.mode||'event'} onChange={e=>setValue({mode:e.target.value,...(e.target.value==='relative'?{offset_days:-7,locked:false}:{}),...(e.target.value==='absolute'?{date:{value:null,certainty:'unknown'}}:{})})}><option value="event">跟随活动日期</option><option value="absolute">指定日期</option><option value="relative">相对活动日期</option><option value="previous_workday">活动前最后一个工作日</option></select></label>}
 {(!isDeadline||value?.mode==='absolute')&&day('date',isDeadline?'截止日期':singleDate?'日期':'开始日期')}
 {isDeadline&&value?.mode==='relative'&&<label>相隔天数（负数为提前）<input type="number" aria-label="相隔天数" value={value.offset_days??-7} onChange={e=>setValue({...value,offset_days:Number(e.target.value)})}/></label>}
 {isTime&&<>{!singleDate&&day('end_date','结束日期')}<label>开始时间<input aria-label="开始时间" type="time" value={value?.time_of_day?.start||''} onChange={e=>setValue({...value,time_of_day:{...value?.time_of_day,start:e.target.value||null,certainty:e.target.value?(value?.time_of_day?.certainty==='tentative'?'tentative':'confirmed'):'unknown'}})}/></label><label>结束时间<input aria-label="结束时间" type="time" value={value?.time_of_day?.end||''} onChange={e=>setValue({...value,time_of_day:{...value?.time_of_day,end:e.target.value||null}})}/></label><label>时刻确定程度{certainty(value?.time_of_day,'time_of_day',true)}</label></>}
 </span>:
 isLocation?<span className="approval-inline-dates"><label>地点<input autoFocus aria-label="地点" value={value?.value||''} onChange={e=>setValue({...value,value:e.target.value||null,certainty:e.target.value?(value?.certainty==='tentative'?'tentative':'confirmed'):'unknown'})}/></label><label>确定程度<select aria-label="地点确定程度" value={value?.certainty||'unknown'} onChange={e=>setValue({...value,certainty:e.target.value,...(e.target.value==='unknown'?{value:null}:{})})}><option value="confirmed">已确定</option><option value="tentative">暂定</option><option value="unknown">未定</option></select></label></span>:
 typeof value==='boolean'?<label><input type="checkbox" checked={value} onChange={e=>{setValue(e.target.checked);void save(e.target.checked);}}/>{label}</label>:
 field==='semester_year'?<input autoFocus aria-label={label} type="number" value={value} onChange={e=>setValue(Number(e.target.value))}/>:
 /^(name|title|canonical_name|owner_org_unit)$/.test(field)?<input autoFocus aria-label={label} value={String(value??'')} onChange={e=>setValue(e.target.value)}/>:
 <textarea autoFocus aria-label={label} rows={3} value={String(value??'')} onChange={e=>setValue(e.target.value)}/>;
 return open?<span className={`approval-inline-editor ${isPeople?'has-people':''}`} onKeyDown={e=>{if(e.key==='Escape'&&!saving){e.stopPropagation();setOpen(false);}if(e.key==='Enter'&&(e.ctrlKey||e.metaKey||(!isPeople&&!isTime&&!isDeadline&&!isLocation&&(e.target as HTMLElement).tagName!=='TEXTAREA'))){e.preventDefault();void save();}}} onBlur={e=>{if(!isPeople&&!e.currentTarget.contains(e.relatedTarget as Node)&&!saving&&!error)void save();}}>
 <fieldset disabled={saving||disabled}>{controls}</fieldset>
 {error&&<span role="alert" className="approval-inline-error">{error}</span>}
 <span className="approval-inline-actions">{saving&&<small role="status">正在更新…</small>}{!isPeople&&<button type="button" disabled={saving} onClick={()=>void save()}>完成</button>}<button type="button" disabled={saving} onMouseDown={e=>e.preventDefault()} onClick={()=>setOpen(false)}>取消</button></span>
 </span>:<span className="approval-inline-value" role="button" tabIndex={disabled?-1:0} aria-label={`修改${label}`} aria-disabled={disabled} title="点击直接修改" onClick={()=>void start()} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();void start();}}}>{children}</span>;
}
