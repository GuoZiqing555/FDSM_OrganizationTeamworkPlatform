'use client';
import Link from '@/lib/tenant-navigation';
import {Region} from '@/components/region';

import { useEffect, useState } from 'react';
import {ChevronRight} from 'lucide-react';
import './account.css';
import {ContactInformation} from '@/components/contact-information';
import {NotificationBindings} from '@/components/notification-bindings';
import { patch } from '@/lib/api';
import { Shell } from '@/components/shell';
import { useActor } from '@/lib/use-actor';
import {adminItems} from '@/lib/navigation-assembly';
import {useFeatures} from '@/lib/features';
import {useOrganizationBrand} from '@/lib/organization-brand';
import { roleLabel } from '@/components/shell';

export default function SettingsPage() {
  const actor=useActor();
  const {managed}=useOrganizationBrand(),{flags,ready}=useFeatures();
  const shortcuts=actor?.role==='admin'?adminItems({managed,flags,ready},true):[];
  const [current,setCurrent]=useState('');
  const [next,setNext]=useState('');
  const [confirm,setConfirm]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [success,setSuccess]=useState('');
  const [username,setUsername]=useState('');
  const [usernameBusy,setUsernameBusy]=useState(false);
  const [usernameError,setUsernameError]=useState('');
  const [usernameMessage,setUsernameMessage]=useState('');
  useEffect(()=>{if(actor?.username)setUsername(actor.username);},[actor?.username]);
  async function save(e:React.FormEvent) {
    e.preventDefault();setError('');setSuccess('');
    if(next!==confirm){setError('两次输入的新密码不一致');return;}
    setBusy(true);
    try { await patch('me/password',{current_password:current,new_password:next});setCurrent('');setNext('');setConfirm('');setSuccess('密码已更新'); }
    catch(e:any){setError(e.message);}finally{setBusy(false);}
  }
  async function saveUsername(e:React.FormEvent){e.preventDefault();setUsernameBusy(true);setUsernameMessage('');setUsernameError('');try{const saved=await patch('me/username',{username});setUsername(saved.username);window.dispatchEvent(new Event('account-updated'));setUsernameMessage('用户名已更新，下次登录请使用新用户名。');}catch(e:any){setUsernameError(e.message);}finally{setUsernameBusy(false);}}
  return <Shell title="账号设置" className="account-page" action={shortcuts.map(item=>
    <Link key={item.id} className="text-link" href={item.href}>{item.label} <ChevronRight size={16}/></Link>)}>
   <div className="account-layout">
    {actor&&<section className="account-profile" aria-label="个人身份">
      <span aria-hidden="true">{actor.display_name?.slice(0,1)}</span>
      <div><h2>{actor.display_name}</h2>{actor.display_name!==(actor.identity||roleLabel(actor.role))&&<p>{actor.identity||roleLabel(actor.role)}</p>}</div>
      <div><p>所属部门</p><strong>{actor.org_unit||'未填写'}</strong></div>
      <div><p>登录账号</p><strong>{actor.username}</strong></div>
    </section>}
    <Region name="settings.sections" items={{
     contact:<div className="account-details"><ContactInformation editable/></div>,
     receivers:<section className="panel account-receivers"><h2>通知接收</h2><NotificationBindings/></section>,
    }}/>
    <section className="panel account-login">
     <h2>登录与安全</h2>
     <form onSubmit={saveUsername}>
      <label>登录用户名<input value={username} maxLength={80} onChange={e=>setUsername(e.target.value)} autoComplete="username" required/></label>
      <p>修改用户名不会改变实名、任职或已关联的任务。</p>
      {usernameMessage&&<div role="status" className="notice">{usernameMessage}</div>}
      {usernameError&&<div role="alert" className="error-box">{usernameError}</div>}
      <button className="btn btn-secondary" disabled={usernameBusy||username.trim()===actor?.username}>{usernameBusy?'保存中…':'保存用户名'}</button>
     </form>
     <form onSubmit={save}>
      <h3>修改密码</h3>
      <input hidden readOnly autoComplete="username" value={actor?.username||''}/>
      <label>当前密码<input type="password" autoComplete="current-password" value={current} onChange={e=>setCurrent(e.target.value)} required/></label>
      <label>新密码<input type="password" autoComplete="new-password" placeholder="至少 10 个字符" minLength={10} value={next} onChange={e=>setNext(e.target.value)} required/></label>
      <label>确认新密码<input type="password" autoComplete="new-password" minLength={10} value={confirm} onChange={e=>setConfirm(e.target.value)} required/></label>
      {error&&<div className="error-box" role="alert">{error}</div>}{success&&<div className="notice" role="status">{success}</div>}
      <button className="btn btn-primary" disabled={busy}>{busy?'保存中…':'保存新密码'}</button>
     </form>
    </section>
   </div>
  </Shell>;
}
