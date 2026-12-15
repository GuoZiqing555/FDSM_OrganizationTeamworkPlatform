'use client';
import {tenantSessionStorage,tenantPath} from '@/lib/tenant-path';

import { useEffect,useRef,useState,type CSSProperties } from 'react';
import {useRouter,useTenantBase} from '@/lib/tenant-navigation';
import {useOrganizationRuntime,type Snapshot} from '@/lib/organization-runtime';
import {post} from '@/lib/api';
import {useFeatures} from '@/lib/features';
import {allowMovement,cancelMotion,playMotion} from '@/lib/motion';
import {useOrganizationBrand} from '@/lib/organization-brand';

export default function Login() {
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const brand=useOrganizationBrand();
  const router=useRouter();
  const {startSession,refresh}=useOrganizationRuntime();
  const {ready,flags}=useFeatures();
  const form=useRef<HTMLFormElement>(null),introduced=useRef(false);
  const [code,setCode]=useState('');
  const activate=typeof location!=='undefined'&&new URLSearchParams(location.search).get('activate')==='1';
  useEffect(()=>{
    const element=form.current;
    if(!ready||introduced.current||!element)return;
    introduced.current=true;
    if(document.documentElement.dataset.motionLevel!=='full'||!allowMovement()||document.documentElement.dataset.motionInput==='keyboard'||element.contains(document.activeElement))return;
    const style=getComputedStyle(document.documentElement);
    const duration=parseFloat(style.getPropertyValue('--motion-dialog'));
    const easing=style.getPropertyValue('--motion-out').trim();
    if(duration&&easing)playMotion(element,[{opacity:.72,translate:'0 14px'},{opacity:1,translate:'none'}],{duration,easing});
    return()=>cancelMotion(element);
  },[ready,flags.animations]);
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try {
      if(setup)await post('auth/activate',{code,password});
      const result=await post<{token:string;conversation_id?:string;runtime:Snapshot}>('auth/login',{username:setup?'admin':username,password,include_runtime:true});
      startSession(result.token,result.runtime);
      tenantSessionStorage.removeItem('ai_conversation_id');
      if(result.conversation_id)tenantSessionStorage.setItem('ai_conversation_id',result.conversation_id);
      const next=new URLSearchParams(location.search).get('next');
      router.replace(next&&/^\/(?!\/)/.test(next)&&!next.includes('\\')&&!/^\/login(?:[/?#]|$)/.test(next)?next:'/');
    }
    catch (err:any) {
      if(setup)await refresh();
      setError(err.status === 401 ? '账号或密码错误，如果忘记密码请联系系统管理员重置' : err.message);
      setBusy(false);
    }
  }
  const setup=activate&&brand.activation_available;
  const base=useTenantBase();
  const image=brand.login_image_url?tenantPath(brand.login_image_url,base):'';
  return <main className={`login-page ${image?'login-branded':'login-plain'}`} style={image?{'--login-image':`url("${image}")`} as CSSProperties:undefined}>
    <div className="login-panel">
      <form ref={form} onSubmit={submit} className="login-form" onFocusCapture={()=>{if(form.current)cancelMotion(form.current);}}>
        <div className="eyebrow">{brand.name} · ORGANIZATION OS</div>
        <h1>{setup?'激活组织管理员':brand.login_title}</h1>
        <p>{setup?'设置 admin 账号的登录密码':brand.login_description}</p>
        {setup?<label>组织激活码<input value={code} onChange={e=>setCode(e.target.value.trim())} autoComplete="off" required/></label>:
          <label>用户名<input value={username} onChange={e=>setUsername(e.target.value)} autoComplete="username" required/></label>}
        <label>{setup?'设置密码（至少 14 字节）':'密码'}
          <input value={password} onChange={e=>setPassword(e.target.value)} type="password" autoComplete={setup?'new-password':'current-password'} required/>
        </label>
        {error&&<div className="error-box" data-motion-detail="feedback">{error}</div>}
        <button className="btn btn-primary wide" disabled={busy}>{busy?'处理中…':setup?'激活并登录':'登录工作台'}</button>
        {brand.activation_available&&<a className="btn btn-quiet" href={tenantPath(setup?'/login':'/login?activate=1')}>{setup?'返回登录':'激活初始管理员'}</a>}
      </form>
    </div>
  </main>;
}
