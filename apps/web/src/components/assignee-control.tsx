'use client';
import * as React from 'react';
import {createPortal} from 'react-dom';
import {useFeatures} from '@/lib/features';
import {useMotionSurface} from '@/lib/motion';
import Link from '@/lib/tenant-navigation';
import {Overlay} from './workspace-ui';
import {AssigneePanel} from './assignee-picker';
import {PhoneShell} from '@/lib/phone';
import {ChevronRight,UserRoundPlus,UsersRound} from 'lucide-react';

export function AssigneeControl({ people, value, onChange, disabled = false,defaultDepartments=[],single=false,label='负责人' }: { people: any[]; value: string[]; onChange: (value: string[]) => void; disabled?: boolean;defaultDepartments?:string[];single?:boolean;label?:string }) {
 const {flags,ready}=useFeatures();
 const {open,showPanel,setOpen}=useMotionSurface(false,ready&&flags.animations,'--motion-dialog-exit');
 const [session,setSession]=React.useState(0);
 const phone=React.useContext(PhoneShell);
 const [draft,setDraft]=React.useState<string[]>([]);
 if(phone){
  const assigned=value.map(id=>people.find(person=>person.id===id));
  const names=assigned.map(person=>person?.display_name||'账号不可用');
  const summary=names.length>2?names[0]+' 等 '+names.length+' 人':names.join('、');
  const Icon=value.length?UsersRound:UserRoundPlus;
  const close=()=>setOpen(false);
  const confirm=()=>{
   if(disabled)return;
   if(draft.length!==value.length||draft.some((id,i)=>id!==value[i]))onChange(draft);
   close();
  };
  if(disabled)return <div className="phone-owners readonly">
   <UsersRound size={17} aria-label={label}/>
   {assigned.map((p,i)=>p?.person_id?<Link key={value[i]} href={'/people/'+p.person_id}>{names[i]}</Link>:<span key={value[i]}>{names[i]}</span>)}
   {!names.length&&<span>未指定{label}</span>}
  </div>;
  return <>
   <button type="button" className="phone-owners" aria-haspopup="dialog" aria-expanded={open}
    aria-label={summary?label+'，'+names.join('、'):'添加'+label}
    onClick={()=>{setDraft(value);setSession(n=>n+1);setOpen(true);}}>
    <Icon size={17}/><span>{summary||'添加'+label}</span>{summary&&<ChevronRight size={15}/>}
   </button>
   {showPanel&&createPortal(<Overlay title={'选择'+label} open={open} close={close} className="phone-people-sheet">
    <AssigneePanel key={session} people={people} value={draft} onChange={setDraft} single={single}
      defaultDepartments={defaultDepartments} onDone={confirm} phoneLabel={label}/>
   </Overlay>,document.body)}
  </>;
 }
 return <div className="task-assignees"><button type="button" className="task-assignee-button" disabled={disabled} aria-expanded={open} onClick={()=>{
  if(!open)setSession(value=>value+1);
  setOpen(!open);
 }}>{label}</button>
    <div className="task-assignee-names">{value.map(id=>{const person=people.find(p=>p.id===id);return person?.person_id?<Link key={id} href={`/people/${person.person_id}`}>{person.display_name}</Link>:<span key={id}>{person?.display_name||'负责人账号不可用'}</span>;})}</div>
{showPanel&&createPortal(<Overlay title={label} open={open} close={()=>setOpen(false)} className="assignee-side-dialog task-owners"><AssigneePanel key={session} people={people} value={value} onChange={onChange} disabled={disabled} defaultDepartments={defaultDepartments} single={single} onDone={()=>setOpen(false)}/></Overlay>,document.body)}</div>;
}
