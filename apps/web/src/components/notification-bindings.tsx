'use client';

import {useEffect,useState,type FormEvent} from 'react';
import {Bell,ChevronDown,Mail} from 'lucide-react';
import {api,patch,post,remove} from '@/lib/api';
import {BindingGuide,ConfirmationCode,useBindingSteps} from './binding-guide';
import {WechatBinding} from './wechat-binding';
import type {NoticeChannel} from '../../../../packages/notification-channels/types';

type Channel={
 channel:NoticeChannel;name:string;guide?:string;recipient_label?:string;provider_id?:string;host?:string;
 binding?:{destination:string;enabled:boolean}|null;
};
type Status={channels:Channel[]};

export function NotificationBindings({home=false}:{home?:boolean}={}){
 const [expanded,setExpanded]=useState(false),[opened,setOpened]=useState(false);
 const [status,setStatus]=useState<Status>(),[error,setError]=useState('');
 useEffect(()=>{
  const pending=new AbortController();
  void api<Status>('me/notification-channels',{signal:pending.signal}).then(setStatus)
   .catch(problem=>{if(!pending.signal.aborted)setError(problem.message);});
  return()=>pending.abort();
 },[]);
 if(error)return home?null:<p className="error-box" role="alert">{error}</p>;
 if(!status)return home?null:<p role="status">正在读取接收方式…</p>;
 if(!status.channels.length)return home?null:<p>组织还没有开通外部通知。你可以在待办清单查看提醒。</p>;
 const controls=status.channels.map(channel=>channel.channel==='wechat_service'||channel.channel==='wechat_subscription'?
  <WechatBinding key={channel.channel} channel={channel.channel} name={channel.name}/>:
  <ReceiverBinding key={channel.provider_id??channel.channel} channel={channel} updated={setStatus}/>);
 if(!home)return <>{controls}</>;
 return <section className="panel home-notification-guide" aria-label="通知接收">
  <div className="panel-head">
   <div><h3><Bell size={16} aria-hidden="true"/>通知接收</h3><p className="muted">{status.channels.map(channel=>channel.name).join('、')}</p></div>
   <button type="button" className="btn btn-quiet" aria-controls="home-receiver-settings" aria-expanded={expanded} onClick={()=>{setOpened(true);setExpanded(value=>!value);}}>
    {expanded?'收起设置':'设置接收方式'}<ChevronDown size={15} aria-hidden="true"/>
   </button>
  </div>
  <div className="home-receiver-settings" id="home-receiver-settings" hidden={!expanded}>{opened&&controls}</div>
 </section>;
}

function ReceiverBinding({channel,updated}:{channel:Channel;updated:(status:Status)=>void}){
 const [destination,setDestination]=useState(''),[pending,setPending]=useState(''),[code,setCode]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const {step,setStep,open}=useBindingSteps();
 const go=(next:number)=>{if(!next&&channel.provider_id)setDestination('');setCode('');setError('');setStep(next);};
 const recipient=channel.recipient_label||'接收编号';
 const fieldLabel=/^[a-z0-9]/i.test(recipient)?' '+recipient:recipient;
 const email=channel.channel==='email',endpoint='me/notification-channels/'+channel.channel;
 async function run(action:()=>Promise<void>){
  if(busy)return;
  setBusy(true);setError('');
  try{await action();}catch(problem){setError((problem as Error).message);}finally{setBusy(false);}
 }
 function requestCode(event:FormEvent){
  event.preventDefault();
  void run(async()=>{const reply=await post<{destination:string}>(endpoint+'/verification',{destination,provider_id:channel.provider_id});if(channel.provider_id)setDestination('');setPending(reply.destination);go(2);});
 }
 function confirmCode(){
  void run(async()=>{updated(await post<Status>(endpoint+'/confirm',{code}));setPending('');go(3);});
 }
 const binding=channel.binding;
 return <section className="panel wechat-account-panel">
  <div className="panel-head"><h3>{channel.name}</h3>{email?<Mail size={19}/>:<Bell size={19}/>}</div>
  {!open&&error&&<p className="error-box" role="alert">{error}</p>}
  {binding?<div className="wechat-binding-row">
   <div><strong>{binding.destination}</strong><p className="muted">{binding.enabled?'提醒已开启':'提醒已暂停'}</p></div>
   <div className="wechat-actions">
    <button type="button" className="btn btn-quiet" disabled={busy} onClick={()=>void run(async()=>updated(await patch<Status>(endpoint,{enabled:!binding.enabled})))}>{binding.enabled?'暂停接收':'开启接收'}</button>
    <button type="button" className="btn btn-quiet" disabled={busy} onClick={()=>void run(async()=>{updated(await remove<Status>(endpoint));setDestination('');})}>解除绑定</button>
   </div>
  </div>:<div className="wechat-binding-row">
   <p className="muted">{channel.provider_id?'验证你的'+fieldLabel+'，就能收到提醒。':'验证本人'+(email?'邮箱':recipient)+'后，就能收到这里的提醒。'}</p>
   <button type="button" className="btn btn-secondary" onClick={()=>go(pending?2:1)}>{pending?'继续验证':email?'绑定邮箱':'绑定账号'}</button>
  </div>}
  {step>0&&<BindingGuide open={open} step={step} total={3} busy={busy} close={()=>go(0)} back={step===2?()=>go(1):undefined} error={error}
    receiver={step===1&&channel.provider_id?{service:channel.name,label:recipient}:undefined}
    picture={step===3?'done':step===2?'code':email?'email':'receiver'}
    title={step===3?'绑定成功':step===2?'查收确认码':email?'想在哪个邮箱收到提醒？':'填写你的'+fieldLabel}
    description={step===3?'只为当前组织的账号开启。随时可以暂停接收或解除绑定。':step===2?'确认码已发往 '+pending+'，10 分钟内有效。请不要转发给其他人。'+(email?'没有收到时，也可以看看垃圾邮件。':''):
     email?'请使用个人常用邮箱。下一步会给你发一封验证邮件。':channel.guide||'请在组织指定的通知服务里查找个人接收编号，不确定时可以请管理员帮忙。'}>
   {step===1?<form onSubmit={requestCode} className="binding-fields">
    {channel.host&&<p className="binding-provider">发送服务为 <bdi>{channel.host}</bdi>，请确认后再提交。</p>}
    <label>{email?'接收邮箱':recipient}<input value={destination} type={email?'email':'text'} autoComplete={email?'email':'off'} maxLength={email?254:160} required onChange={event=>setDestination(event.target.value)}/></label>
    <button className="btn btn-primary" disabled={busy}>发送确认码</button>
    {pending&&<button type="button" className="btn btn-quiet" onClick={()=>go(2)}>使用刚才的确认码</button>}
   </form>:step===2?<ConfirmationCode value={code} set={setCode} busy={busy} confirm={confirmCode}/>:
    <button type="button" className="btn btn-primary" onClick={()=>go(0)}>完成</button>}
  </BindingGuide>}
 </section>;
}
