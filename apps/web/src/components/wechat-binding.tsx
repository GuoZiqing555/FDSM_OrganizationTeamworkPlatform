'use client';
import {BindingGuide,ConfirmationCode,useBindingSteps} from './binding-guide';

import {useEffect,useState} from 'react';
import {QRCodeSVG} from 'qrcode.react';
import {QrCode} from 'lucide-react';
import {api,patch,post,remove} from '@/lib/api';
import type {WechatChannel} from '../../../../packages/notification-channels/types';

type Pairing={image:string|null;command?:string|null;expires_at:string;scanned:boolean;locked:boolean};
type Status={configured:boolean;binding:{enabled:boolean;subscribed:boolean;bound_at:string}|null;pairing:Pairing|null;
 display_name?:string;subscription_url?:string;subscriptions?:{kind:string;authorized:boolean}[]};
export function WechatBinding({channel,name='微信公众号提醒'}:{channel:WechatChannel;name?:string}){
 const [status,setStatus]=useState<Status>(),[code,setCode]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const {step,setStep,open}=useBindingSteps(),[copied,setCopied]=useState(false);
 const go=(page:number)=>{setError('');setCode('');setCopied(false);setStep(page);};
 const refreshPath='me/notification-channels/'+channel;
 useEffect(()=>{const pending=new AbortController();void api<Status>(refreshPath,{signal:pending.signal})
  .then(setStatus).catch(e=>{if(!pending.signal.aborted)setError(e.message);});return()=>pending.abort();},[refreshPath]);
 const pairing=status?.pairing;
 useEffect(()=>{
  if(!open||!pairing||busy||step<2||step>3)return;
  let active=true;
  const refresh=()=>api<Status>(refreshPath).then(value=>{if(active){setStatus(value);if(!value.pairing&&value.binding)go(4);else if(!value.pairing&&step===3)go(2);}}).catch(()=>{});
  const timer=window.setInterval(refresh,3000);
  return()=>{active=false;clearInterval(timer);};
 },[pairing?.expires_at,refreshPath,busy,step,open]);
 async function run(action:()=>Promise<Status>){
  if(busy)return;
  setBusy(true);setError('');
  try{setStatus(await action());setCode('');}catch(e:any){setError(e.message);}finally{setBusy(false);}
 }
 async function start(manual=false){
  await run(async()=>{
   const next=await post<Pairing>(refreshPath+'/verification',manual?{method:'command'}:{});
   go(next.scanned&&!next.locked?3:2);
   return {...status!,pairing:next};
  });
 }
 function confirmCode(){
  void run(async()=>{const result=await post<Status>(refreshPath+'/confirm',{code});go(4);return result;});
 }
 const expired=!pairing||Date.parse(pairing.expires_at)<=Date.now();
 const subscription=channel==='wechat_subscription',official=status?.display_name||name;
 const authorized=status?.subscriptions?.some(row=>row.authorized);
 const authorization=status?.subscription_url&&<div className="wechat-actions">
  <QRCodeSVG value={status.subscription_url} title="微信订阅授权二维码" size={164} marginSize={4}/>
  <a href={status.subscription_url} target="_blank" rel="noopener noreferrer" className="btn btn-secondary">订阅授权</a>
  <button type="button" className="btn btn-quiet" disabled={busy} onClick={()=>void run(()=>api<Status>(refreshPath))}>刷新授权状态</button>
 </div>;
 const caption=step===1?'同一个微信可以接收多个组织的提醒。请在每个组织分别绑定，本组织内一个微信只能绑定一个账号。':
  step===2?expired||pairing?.locked?'这次验证已过期或错误次数过多，请重新获取。':
   pairing?.scanned?'已收到微信的回应，可以继续填写确认码了。':pairing?.command?'请先关注「'+official+'」，再把下方完整指令发到公众号会话。指令 5 分钟内有效。':
   '请用本人微信扫一扫并关注「'+official+'」。二维码 5 分钟内有效，请不要转发。':
  step===3?'打开「'+official+'」会话，找到这次绑定的六位确认码。请在 5 分钟内填好，不要告诉其他人。':
   subscription&&authorization?authorized?'已收到微信授权。一次性授权用完后，可以再来这里订阅。':'请用微信扫描下方二维码，或在微信里打开「订阅授权」，选择要接收的提醒。':
    '现在可以接收本组织的提醒了。暂停或解绑只影响当前账号，取消关注则会影响这个公众号下的所有组织。';
 return <section className="panel wechat-account-panel">
  <div className="panel-head"><h3>{name}</h3><QrCode size={19}/></div>
  {!open&&error&&<p className="error-box" role="alert">{error}</p>}
  {!status&&!error&&<p className="muted">正在读取绑定状态…</p>}
  {status&&!status.configured&&<p className="muted">组织尚未配置微信公众号。</p>}
  {status?.configured&&<>
   {status.binding?<div className="wechat-binding-row">
    <div><strong>已绑定微信</strong><p className="muted">{!status.binding.subscribed?'请重新关注公众号以接收提醒。':status.binding.enabled?'微信提醒已开启':'微信提醒已暂停'}</p></div>
    <div className="wechat-actions">
     <button className="btn btn-quiet" disabled={busy} onClick={()=>void run(()=>patch<Status>(refreshPath,{enabled:!status.binding!.enabled}))}>{status.binding.enabled?'暂停接收':'开启接收'}</button>
     <button className="btn btn-quiet" disabled={busy} onClick={()=>{if(confirm('解除绑定后，仅停止当前组织这个账号的提醒，其他组织不受影响。继续吗？'))void run(()=>remove<Status>(refreshPath));}}>解除绑定</button>
    </div>
   </div>:<div className="wechat-binding-row">
    <p className="muted">通过公众号接收当前组织的提醒。</p>
    <button type="button" className="btn btn-secondary" disabled={busy} onClick={()=>go(pairing&&!expired&&!pairing.locked?pairing.scanned?3:2:1)}>{pairing&&!expired?'继续绑定':'绑定微信'}</button>
   </div>}
   {step>0&&<BindingGuide open={open} step={step} total={4} busy={busy} error={error} close={()=>go(0)}
    back={step===2||step===3?()=>go(step-1):undefined} description={caption}
    title={step===1?'绑定「'+official+'」':step===2?expired||pairing?.locked?'重新开始验证':pairing?.command?'发送绑定指令':'用微信扫一扫':step===3?'输入确认码':'微信已绑定'}
    picture={step===1?'wechat':step===2?'scan':step===3?'code':'done'}>
    {step===1&&<button type="button" disabled={busy} className="btn btn-primary" onClick={()=>void start()}>开始验证</button>}
    {step===1&&channel==='wechat_service'&&<button type="button" disabled={busy} className="btn btn-quiet" onClick={()=>void start(true)}>在同一部手机上？用指令绑定</button>}
    {step===2&&<>
     {!expired&&!pairing?.locked&&<>
      {pairing?.image&&<img src={pairing.image} alt={pairing.command?"公众号关注二维码":"微信公众号绑定二维码"} onError={()=>setError(pairing.command?"可以在微信中搜索「"+official+"」并关注，再发送下方指令。":"二维码加载失败，请重新获取或返回上一步使用指令绑定。")} referrerPolicy="no-referrer" width={156} height={156}/>}
      {pairing?.command&&<>
       <label>发送给「{official}」<input aria-label="微信绑定指令" value={pairing.command} readOnly onFocus={event=>event.currentTarget.select()}/></label>
       <button type="button" className="btn btn-secondary" onClick={async()=>{
        try{await navigator.clipboard.writeText(pairing.command!);setCopied(true);}
        catch{setError('请点选上面的指令，手动复制到微信。');}
       }}>{copied?'已复制':'复制指令'}</button>
      </>}
      <button type="button" className="btn btn-primary" disabled={busy} onClick={()=>go(3)}>已收到确认码</button>
     </>}
     <button type="button" className="btn btn-quiet" disabled={busy} onClick={()=>void start(!!pairing?.command)}>重新获取{subscription||pairing?.command?'指令':'二维码'}</button>
    </>}
    {step===3&&<ConfirmationCode value={code} set={setCode} busy={busy} confirm={confirmCode}/>}
    {step===4&&<>{subscription&&authorization}<button type="button" className="btn btn-primary" onClick={()=>go(0)}>完成</button></>}
   </BindingGuide>}
   {!open&&status.binding&&subscription&&authorization&&<div className="wechat-binding-row">
    <p className="muted">{authorized?'微信已授权部分通知。一次性授权使用后可重新订阅。':'请在微信中打开授权入口，选择要接收的通知。'}</p>
    {authorization}
   </div>}
  </>}
 </section>;
}
