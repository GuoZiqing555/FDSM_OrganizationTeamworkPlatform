import {BadRequestException,ConflictException,ForbiddenException,NotFoundException,ServiceUnavailableException} from '@nestjs/common';
import {createHash,createHmac,randomInt,randomUUID,timingSafeEqual} from 'node:crypto';
import nodemailer from 'nodemailer';
import {db,many,one} from './db';
import type {Actor} from './security';
import {audit,requireRole} from './security';
import {wechatStatus,beginWechatBinding,finishWechatBinding,updateWechatBinding,removeWechatBinding} from './wechat-notifications';
import {featureSettings} from './feature-settings';
import {reminderSettings,type ReminderKind} from './reminder-settings';
import {protectRecipient,readRecipient} from './extension-recipient';
import {ExtensionError,isExtension,sendExtension} from './extension-transport';
import {channelContract,notificationConfig} from './notification-config';
import {bindingCodeKey,officialAccount,pushWechat,WechatApiError} from './wechat-official';
import type {ChannelConfiguration,EmailConfig,ExtensionType,NoticeChannel,WebhookConfig} from '../../../packages/notification-channels/types';

type Bindable='email'|'webhook'|ExtensionType;
type Target={destination:string;sealed_destination:string|null};
type Challenge=Target&{provider_key:string;code_hash:string;attempts:number;expires_at:Date};
type Notice={notification_id:string;recipient_id:string;kind:string;href:string;created_at:Date;read_at:Date|null;attempts:number};
type Outcome={state:'accepted'|'skipped'|'failed'|'uncertain'|'pending';channel?:NoticeChannel;code?:string;app?:string;message?:string};
const digest=(value:string)=>createHash('sha256').update(value).digest('hex');
const pathFor=(href:string)=>/^\/(?:notifications|(?:tasks|events|projects)\/[0-9a-f-]{36}(?:\?task=[0-9a-f-]{36})?)$/i.test(href)?href:'/notifications';
const verificationHash=(account:string,channel:string,destination:string,code:string)=>createHmac('sha256',bindingCodeKey()).update(
 JSON.stringify([account,channel,destination,code])).digest('hex');
const providerKey=(config:ChannelConfiguration,channel:Bindable)=>channel==='email'?'email':
 channel==='webhook'?digest(config.channels.webhook.url):digest(config.channels[channel].profile_id);
const mask=(value:string)=>value.length>8?value.slice(0,3)+'…'+value.slice(-3):'•••'+value.slice(-1);
const codeOf=(error:any)=>error instanceof WechatApiError||error instanceof ExtensionError?error.code:
 typeof error?.code==='string'&&/^[\w-]{1,48}$/.test(error.code)?error.code:'provider_unavailable';

function bindable(channel:string):Bindable{
 if(channel!=='email'&&channel!=='webhook'&&!isExtension(channel))throw new BadRequestException('通知渠道无效');
 return channel;
}
function bindingConfig(channel:Bindable){
 const config=notificationConfig();
 if(!config?.channels[channel]?.enabled)throw new NotFoundException('组织尚未启用此通知渠道');
 return config;
}

async function sendEmail(config:EmailConfig,destination:string,subject:string,body:string,key:string){
 const transport=nodemailer.createTransport({host:config.host,port:config.port,secure:config.secure,requireTLS:!config.secure,
  auth:{user:config.user,pass:config.password},connectionTimeout:7000,greetingTimeout:7000,socketTimeout:11000,
  disableFileAccess:true,disableUrlAccess:true});
 try{
  const result=await transport.sendMail({from:{address:config.from,name:config.name||'组织工作台'},to:{address:destination,name:''},
   subject,text:body,messageId:`<${key}@${config.from.split('@')[1]}>`});
  if(!result.accepted.length)throw Object.assign(new Error('Email rejected'),{code:'recipient_rejected'});
 }finally{transport.close();}
}

async function sendWebhook(config:WebhookConfig,body:Record<string,unknown>,key:string){
 const data=JSON.stringify(body),time=String(Math.floor(Date.now()/1000));
 const signature=createHmac('sha256',config.secret).update(time+'.'+data).digest('hex');
 let response:Response;
 try{response=await fetch(config.url,{method:'POST',body:data,redirect:'error',signal:AbortSignal.timeout(8000),
  headers:{'Content-Type':'application/json','Idempotency-Key':key,'X-Notice-Timestamp':time,'X-Notice-Signature':'sha256='+signature,
   ...(config.bearer?{Authorization:'Bearer '+config.bearer}:{})}});}
 catch{throw new WechatApiError('webhook_connection',true);}
 await response.body?.cancel().catch(()=>{});
 if(!response.ok)throw new WechatApiError('webhook_http_'+response.status,response.status>=500);
}

export function channelBinding(actor:Actor,channel:string){
 if(channel==='wechat_service'||channel==='wechat_subscription')return {
  status:()=>wechatStatus(actor,channel),
  verify:(body:any)=>beginWechatBinding(actor,channel,body?.method==='command'),
  confirm:(code:unknown)=>finishWechatBinding(actor,code,channel),
  toggle:(enabled:unknown)=>updateWechatBinding(actor,enabled,channel),
  remove:()=>removeWechatBinding(actor,channel),
 };
 return {
  async status(){
   const current=(await personalNotificationChannels(actor)).channels.find(item=>item.channel===channel);
   if(!current)throw new BadRequestException('请选择已启用的通知渠道');
   return current;
  },
  verify:(body:any)=>startChannelBinding(actor,channel,body?.destination,body?.provider_id),
  confirm:(code:unknown)=>confirmChannelBinding(actor,channel,code),
  toggle:(enabled:unknown)=>changeChannelBinding(actor,channel,enabled),
  remove:()=>changeChannelBinding(actor,channel,undefined,true),
 };
}

export async function deliveryReport(actor:Actor){
 requireRole(actor,'admin');
 const config=notificationConfig();
 return (await notificationChannelOverview()).map(item=>{
  const channel:NoticeChannel=item.channel;
  const profile=config?.channels[channel];
  const name=profile&&('display_name' in profile?profile.display_name:profile.name);
  return {...item,channel_name:name||channelContract.channels[channel]||channel};
 });
}

export async function personalNotificationChannels(actor:Actor){
 const config=notificationConfig();
 if(!config)return {channels:[]};
 const bindings=await many<Target&{channel:Bindable;provider_key:string;enabled:boolean;bound_at:Date}>(
  'SELECT channel,provider_key,destination,sealed_destination,enabled,bound_at FROM notification_channel_bindings WHERE account_id=$1',[actor.id]);
 return {channels:(Object.keys(config.channels) as NoticeChannel[]).filter(channel=>config.channels[channel].enabled).map(channel=>{
  if(channel==='email'||channel==='webhook'||isExtension(channel)){
   const row=bindings.find(item=>item.channel===channel&&item.provider_key===providerKey(config,channel));
   return {channel,name:config.channels[channel].name||channelContract.channels[channel],guide:channel==='email'?'':config.channels[channel].guide,
    ...(isExtension(channel)?{recipient_label:config.channels[channel].manifest.recipient_label,
     provider_id:config.channels[channel].profile_id,host:new URL(config.channels[channel].manifest.endpoint).hostname}:{}),
    binding:row?{destination:isExtension(channel)?mask(readRecipient(config.channels[channel],actor.id,row)):row.destination,enabled:row.enabled,bound_at:row.bound_at}:null};
  }
  return {channel,name:config.channels[channel].display_name||channelContract.channels[channel]};
 })};
}

export async function startChannelBinding(actor:Actor,key:string,input:unknown,providerId?:unknown){
 const channel=bindable(key),config=bindingConfig(channel),provider=providerKey(config,channel);
 if(isExtension(channel)&&config.channels[channel].profile_id!==providerId)throw new ConflictException('组织已更换渠道，请刷新页面后重新绑定');
 const destination=typeof input==='string'?input.trim():'';
 if(channel==='email'?!channelContract.validEmail(destination):!/^[\w.@:+-]{3,160}$/.test(destination))
  throw new BadRequestException(channel==='email'?'请输入有效的邮箱地址':'请输入通知服务的接收编号');
 if(!actor.login_session)throw new ForbiddenException('请重新登录');
 const target=channel==='email'?destination.toLowerCase():destination;
 const stored=isExtension(channel)?protectRecipient(config.channels[channel],actor.id,target):{destination:target,sealed_destination:null};
 const code=String(randomInt(0,1_000_000)).padStart(6,'0'),hash=verificationHash(actor.id,channel,stored.destination,code);
 await db.transaction(async tx=>{
  await tx.query('LOCK TABLE notification_channel_challenges IN SHARE ROW EXCLUSIVE MODE');
  const recent=await one(`SELECT 1 FROM notification_channel_challenges WHERE channel=$1 AND created_at>now()-interval '60 seconds'
   AND (account_id=$2 OR (provider_key=$3 AND destination=$4))`,[channel,actor.id,provider,stored.destination],tx);
  if(recent)throw new BadRequestException('请在一分钟后再发送确认码');
  await tx.query(`INSERT INTO notification_channel_challenges(account_id,channel,provider_key,destination,code_hash,session_id,sealed_destination,expires_at)
   VALUES($1,$2,$3,$4,$5,$6,$7,now()+interval '10 minutes') ON CONFLICT(account_id,channel) DO UPDATE SET
    provider_key=EXCLUDED.provider_key,destination=EXCLUDED.destination,code_hash=EXCLUDED.code_hash,session_id=EXCLUDED.session_id,
    sealed_destination=EXCLUDED.sealed_destination,attempts=0,created_at=now(),expires_at=EXCLUDED.expires_at`,[actor.id,channel,provider,stored.destination,hash,actor.login_session,stored.sealed_destination]);
 });
 try{
  const receipt=randomUUID();
  if(channel==='email')await sendEmail(config.channels.email,target,'工作台通知绑定确认码',`确认码为 ${code}，10 分钟内有效。`,receipt);
  else if(isExtension(channel))await sendExtension(config.channels[channel],{id:receipt,recipient:target,code});
  else await sendWebhook(config.channels.webhook,{type:'binding_verification',recipient:target,code,expires_in:600},receipt);
 }catch{throw new ServiceUnavailableException('通知服务暂时无法发送确认码，请稍后重试');}
 return {destination:isExtension(channel)?mask(target):target,expires_in:600};
}

export async function confirmChannelBinding(actor:Actor,key:string,input:unknown){
 const channel=bindable(key),config=bindingConfig(channel);
 if(typeof input!=='string'||!/^\d{6}$/.test(input))throw new BadRequestException('请输入六位确认码');
 let result:string;
 try{result=await db.transaction(async tx=>{
  const pending=await one<Challenge>(`SELECT destination,sealed_destination,provider_key,code_hash,attempts,expires_at FROM notification_channel_challenges
   WHERE account_id=$1 AND channel=$2 AND session_id=$3 AND expires_at>now() FOR UPDATE`,[actor.id,channel,actor.login_session],tx);
  if(!pending||pending.attempts>=5||pending.provider_key!==providerKey(config,channel))return 'expired';
  if(!timingSafeEqual(Buffer.from(pending.code_hash),Buffer.from(verificationHash(actor.id,channel,pending.destination,input)))){
   await tx.query('UPDATE notification_channel_challenges SET attempts=attempts+1 WHERE account_id=$1 AND channel=$2',[actor.id,channel]);
   return 'mismatch';
  }
  await tx.query(`INSERT INTO notification_channel_bindings(account_id,channel,provider_key,destination,sealed_destination) VALUES($1,$2,$3,$4,$5)
   ON CONFLICT(account_id,channel) DO UPDATE SET provider_key=EXCLUDED.provider_key,destination=EXCLUDED.destination,sealed_destination=EXCLUDED.sealed_destination,enabled=true,bound_at=now()`,
   [actor.id,channel,pending.provider_key,pending.destination,pending.sealed_destination]);
  await tx.query('DELETE FROM notification_channel_challenges WHERE account_id=$1 AND channel=$2',[actor.id,channel]);
  await audit(tx,actor,'bind_notification_channel','notification_channel',actor.id,null,{channel});
  return 'bound';
 });}catch(error:any){
  if(error.code==='23505')throw new ConflictException('此接收地址已绑定组织内的另一个账户');
  throw error;
 }
 if(result==='expired')throw new BadRequestException('确认码已失效，请重新发送');
 if(result==='mismatch')throw new BadRequestException('确认码不正确');
 return personalNotificationChannels(actor);
}

export async function changeChannelBinding(actor:Actor,key:string,enabled?:unknown,unbind=false){
 const channel=bindable(key);
 const provider=isExtension(channel)?providerKey(bindingConfig(channel),channel):null;
 if(!unbind&&typeof enabled!=='boolean')throw new BadRequestException('请选择是否接收通知');
 await db.transaction(async tx=>{
  if(unbind){
   await tx.query('DELETE FROM notification_channel_bindings WHERE account_id=$1 AND channel=$2 AND ($3::text IS NULL OR provider_key=$3)',[actor.id,channel,provider]);
   await tx.query('DELETE FROM notification_channel_challenges WHERE account_id=$1 AND channel=$2 AND ($3::text IS NULL OR provider_key=$3)',[actor.id,channel,provider]);
  }else if(!await one('UPDATE notification_channel_bindings SET enabled=$3 WHERE account_id=$1 AND channel=$2 AND ($4::text IS NULL OR provider_key=$4) RETURNING account_id',
   [actor.id,channel,enabled,provider],tx))throw new NotFoundException('尚未绑定此渠道');
  await audit(tx,actor,unbind?'unbind_notification_channel':'toggle_notification_channel','notification_channel',actor.id,null,{channel,...(unbind?{}:{enabled})});
 });
 return personalNotificationChannels(actor);
}

async function deliver(config:ChannelConfiguration,notice:Notice):Promise<Outcome>{
 const order=config.routes.by_kind[notice.kind]??config.routes.default;
 if(!order.length||notice.read_at)return {state:'skipped',code:'not_routed'};
 let last:Outcome={state:'skipped',code:'not_bound'};
 const label=(config.prefix||'')+channelContract.kinds[notice.kind]+(config.suffix||'');
 const url=config.public_origin?config.public_origin.replace(/\/$/,'')+pathFor(notice.href):'';
 for(const channel of order){
  if(!config.channels[channel].enabled)continue;
  if(channel==='email'||channel==='webhook'||isExtension(channel)){
   const target=await one<Target>(`SELECT b.destination,b.sealed_destination FROM notification_channel_bindings b JOIN accounts a ON a.id=b.account_id
    WHERE b.account_id=$1 AND b.channel=$2 AND b.provider_key=$3 AND b.enabled AND b.bound_at<=$4 AND a.deleted_at IS NULL`,
   [notice.recipient_id,channel,providerKey(config,channel),notice.created_at]);
   if(!target)continue;
   try{
    if(channel==='email')await sendEmail(config.channels.email,target.destination,label,
     `你有一条新的${label}。请打开组织工作台的待办清单查看。${url?'\n'+url:''}`,notice.notification_id);
    else if(isExtension(channel))await sendExtension(config.channels[channel],{
     id:notice.notification_id,recipient:readRecipient(config.channels[channel],notice.recipient_id,target),title:label,kind:notice.kind,url,
    });
    else await sendWebhook(config.channels.webhook,{type:'notification',id:notice.notification_id,recipient:target.destination,
     kind:notice.kind,title:label,url:url||null,created_at:notice.created_at},notice.notification_id);
    return {state:'accepted',channel};
   }catch(error:any){
    const code=codeOf(error);
    if((error instanceof WechatApiError||error instanceof ExtensionError)&&error.uncertain||['ETIMEDOUT','ESOCKET'].includes(code))return {state:'uncertain',channel,code};
    last={state:'failed',channel,code};
   }
   continue;
  }
  const account=officialAccount(channel),template=account?.templates[notice.kind];
  if(!account||!template)continue;
  const target=await one<{open_id:string}>(`SELECT b.open_id FROM wechat_bindings b JOIN accounts a ON a.id=b.account_id WHERE b.account_id=$1
   AND app_id=$2 AND b.enabled AND b.subscribed AND bound_at<=$3 AND a.deleted_at IS NULL`,[notice.recipient_id,account.app_id,notice.created_at]);
  if(!target)continue;
  const grantKey=[account.app_id,target.open_id,template.id];
  let reserved:{occurred_at:string}|null=null;
  if(channel==='wechat_subscription'){
   const eligible=template.reusable?
    await one('SELECT 1 FROM wechat_subscriptions WHERE app_id=$1 AND open_id=$2 AND template_id=$3 AND granted',grantKey):
    reserved=await one<{occurred_at:string}>(`UPDATE wechat_subscriptions SET credits=credits-1
     WHERE app_id=$1 AND open_id=$2 AND template_id=$3 AND granted AND credits>0 RETURNING occurred_at`,grantKey);
   if(!eligible){last={state:'skipped',channel,app:account.app_id,code:'subscription_required'};continue;}
  }
  try{
   const message=await pushWechat(account,target.open_id,notice.kind,new Date(notice.created_at),notice.href,label);
   return {state:'accepted',channel,app:account.app_id,message};
  }catch(error){
   const code=codeOf(error);
   if(error instanceof WechatApiError&&error.uncertain)return {state:'uncertain',channel,app:account.app_id,code};
   if(channel==='wechat_subscription'&&['43101','43004'].includes(code))
    await db.query('UPDATE wechat_subscriptions SET granted=false,credits=0 WHERE app_id=$1 AND open_id=$2 AND template_id=$3',grantKey);
   else if(reserved)await db.query(`UPDATE wechat_subscriptions SET credits=credits+1 WHERE app_id=$1 AND open_id=$2 AND template_id=$3
    AND granted AND occurred_at=$4`,[...grantKey,reserved.occurred_at]);
   last={state:notice.attempts<4&&(code.startsWith('token_')||code==='-1')?'pending':'failed',channel,app:account.app_id,code};
  }
 }
 return last;
}

let running=false;
export async function processNotificationChannels(){
 if(running)return;
 const config=notificationConfig();
 if(!config)return;
 running=true;
 try{
  await db.query(`UPDATE notification_channel_deliveries SET state='uncertain',result_code='interrupted',changed_at=now()
   WHERE state='sending' AND changed_at<now()-interval '2 minutes'`);
  await db.query(`INSERT INTO notification_channel_deliveries(notification_id)
   SELECT n.id FROM notifications n WHERE n.created_at >= $1 AND n.created_at > now()-interval '1 day' AND n.kind=ANY($2::text[])
    AND NOT EXISTS(SELECT 1 FROM notification_channel_deliveries d WHERE d.notification_id=n.id)
   ORDER BY n.created_at,n.id LIMIT 80 ON CONFLICT DO NOTHING`,[config.active_since,Object.keys(channelContract.kinds)]);
  const [{review},{rules}]=await Promise.all([featureSettings(),reminderSettings()]);
  for(let count=0;count<12;count++){
   const job=await db.transaction(async tx=>{
    const row=await one<Notice>(`SELECT n.id AS notification_id,n.recipient_id,n.kind,n.href,n.created_at,n.read_at,d.attempts
     FROM notification_channel_deliveries d JOIN notifications n ON n.id=d.notification_id
     WHERE d.state='pending' AND d.available_at<=now() ORDER BY d.available_at,d.notification_id LIMIT 1 FOR UPDATE OF d SKIP LOCKED`,[],tx);
    if(!row)return null;
    await tx.query("UPDATE notification_channel_deliveries SET state='sending',attempts=attempts+1,changed_at=now() WHERE notification_id=$1",[row.notification_id]);
    return {...row,attempts:row.attempts+1};
   });
   if(!job)break;
   const current=notificationConfig();
   const enabled=current&&(!job.kind.startsWith('review_')||review)&&rules[job.kind as ReminderKind]!==false&&
    new Date(job.created_at).getTime()>=new Date(current.active_since).getTime()&&Date.now()-new Date(job.created_at).getTime()<86400000;
   const outcome:Outcome=enabled?await deliver(current,job):{state:'skipped',code:'expired_or_disabled'};
   await db.query(`UPDATE notification_channel_deliveries SET state=$2,channel=$3,result_code=$4,app_id=$5,message_id=$6,
    changed_at=now(),available_at=now()+$7::int*interval '1 second' WHERE notification_id=$1 AND state='sending'`,
   [job.notification_id,outcome.state,outcome.channel??null,outcome.code??null,outcome.app??null,outcome.message??null,
    outcome.state==='pending'?Math.min(900,30*2**job.attempts):0]);
  }
 }finally{running=false;}
}

export async function notificationChannelOverview(appId?:string){
 return many(`SELECT d.notification_id,d.channel,n.kind,a.display_name,d.attempts,d.result_code,d.result_code AS provider_code,d.changed_at,
  CASE WHEN r.delivered THEN 'delivered' WHEN r.delivered=false THEN 'failed' ELSE d.state END AS state
  FROM notification_channel_deliveries d JOIN notifications n ON n.id=d.notification_id
  JOIN accounts a ON a.id=n.recipient_id
  LEFT JOIN wechat_receipts r ON r.app_id=d.app_id AND r.message_id=d.message_id
  WHERE ($1::text IS NULL OR d.app_id=$1)
  ORDER BY d.changed_at DESC,d.notification_id LIMIT 25`,[appId??null]);
}
