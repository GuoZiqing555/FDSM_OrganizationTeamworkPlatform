import {BadRequestException,ConflictException,ForbiddenException,NotFoundException} from '@nestjs/common';
import {createHmac,randomBytes,randomUUID,timingSafeEqual} from 'node:crypto';
import {organizationSettings} from './deployed-organization';
import {db,many,one} from './db';
import {Actor,audit} from './security';
import type {WechatChannel} from '../../../packages/notification-channels/types';
import type {OfficialAccount} from './wechat-official';
import {bindingCodeKey,decryptEvent,encryptWechatReply,issueQr,officialAccount,qrImage,requireOfficialAccount,verifyWechatUrl,xmlValue} from './wechat-official';

type Pairing={scene:string;app_id:string;ticket:string;expires_at:Date;created_at:Date;candidate:string|null;attempts:number};
const safeOpenId=(value:string)=>/^[\w-]{3,128}$/.test(value);
const confirmCode=(scene:string,openId:string)=>String(createHmac('sha256',bindingCodeKey()).update(scene+':'+openId)
 .digest().readUInt32BE(0)%1000000).padStart(6,'0');
const pairView=(row:Pairing,account:OfficialAccount)=>({
 image:row.ticket?qrImage(row.ticket):account.follow_qr_url||null,
 command:row.ticket?null:'绑定 '+row.scene,expires_at:row.expires_at,scanned:!!row.candidate,locked:row.attempts>=5,
});

export async function wechatStatus(actor:Actor,channel:WechatChannel){
 const account=officialAccount(channel);
 if(!account)return {configured:false,binding:null,pairing:null};
 const [binding,request,grants]=await Promise.all([
  one<{enabled:boolean;subscribed:boolean;bound_at:Date}>('SELECT enabled,subscribed,bound_at FROM wechat_bindings WHERE account_id=$1 AND app_id=$2',[actor.id,account.app_id]),
  one<Pairing>('SELECT * FROM wechat_binding_requests WHERE account_id=$1 AND app_id=$2 AND session_id=$3 AND expires_at>now()',[actor.id,account.app_id,actor.login_session]),
  account.channel==='wechat_subscription'?many<{template_id:string;credits:number;granted:boolean}>(`
   SELECT s.template_id,s.credits,s.granted FROM wechat_subscriptions s JOIN wechat_bindings b ON b.app_id=s.app_id AND b.open_id=s.open_id
   WHERE b.account_id=$1 AND b.app_id=$2`,[actor.id,account.app_id]):[],
 ]);
 const subscriptions=account.channel==='wechat_subscription'?Object.entries(account.templates).map(([kind,template])=>{
  const grant=grants.find(row=>row.template_id===template.id);
  return {kind,authorized:!!grant?.granted&&(template.reusable===true||grant.credits>0)};
 }):[];
 return {configured:true,binding,pairing:request?pairView(request,account):null,channel:account.channel,
  display_name:account.display_name,subscription_url:account.subscription_url,subscriptions};
}

export async function beginWechatBinding(actor:Actor,channel:WechatChannel,manual=false){
 const account=requireOfficialAccount(channel);
 const previous=await one<Pairing>(`SELECT * FROM wechat_binding_requests WHERE account_id=$1 AND app_id=$2 AND session_id=$3
   AND created_at>now()-interval '15 seconds' AND expires_at>now()`,[actor.id,account.app_id,actor.login_session]);
 if(previous&&(!manual||!previous.ticket)&&previous.attempts<5&&(!account.shared_scope||previous.scene.startsWith('orgb_'+account.shared_scope)))return pairView(previous,account);
 const scene='orgb_'+(account.shared_scope||'')+randomBytes(account.shared_scope?14:20).toString('hex');
 let ticket='';
 if(channel==='wechat_service'&&!manual){
  try{ticket=await issueQr(account,scene);}
  catch{/* The same pairing can be completed by sending its command. */}
 }
 const row=await one<Pairing>(`INSERT INTO wechat_binding_requests(account_id,session_id,app_id,scene,ticket,expires_at)
   VALUES($1,$2,$3,$4,$5,now()+interval '5 minutes') ON CONFLICT(account_id,app_id) DO UPDATE SET session_id=EXCLUDED.session_id,
   app_id=EXCLUDED.app_id,scene=EXCLUDED.scene,ticket=EXCLUDED.ticket,expires_at=EXCLUDED.expires_at,created_at=now(),candidate=NULL,attempts=0
   RETURNING *`,[actor.id,actor.login_session,account.app_id,scene,ticket]);
 return pairView(row!,account);
}

export async function finishWechatBinding(actor:Actor,code:unknown,channel:WechatChannel){
 const account=requireOfficialAccount(channel);
 if(typeof code!=='string'||!/^\d{6}$/.test(code))throw new BadRequestException('请输入微信公众号发来的六位确认码');
 let result;
 try{result=await db.transaction(async tx=>{
  const row=await one<Pairing>(`SELECT * FROM wechat_binding_requests WHERE account_id=$1 AND app_id=$2 AND session_id=$3
    AND expires_at>now() FOR UPDATE`,[actor.id,account.app_id,actor.login_session],tx);
  if(!row?.candidate||row.attempts>=5)return 'expired';
  if(!timingSafeEqual(Buffer.from(code),Buffer.from(confirmCode(row.scene,row.candidate)))){
   await tx.query('UPDATE wechat_binding_requests SET attempts=attempts+1 WHERE account_id=$1 AND app_id=$2',[actor.id,account.app_id]);
   return 'mismatch';
  }
  await tx.query(`INSERT INTO wechat_bindings(account_id,binding_id,app_id,open_id) VALUES($1,$2,$3,$4)
    ON CONFLICT(account_id,app_id) DO UPDATE SET binding_id=EXCLUDED.binding_id,open_id=EXCLUDED.open_id,
    enabled=true,subscribed=true,bound_at=now()`,[actor.id,randomUUID(),account.app_id,row.candidate]);
  await tx.query('DELETE FROM wechat_binding_requests WHERE account_id=$1 AND app_id=$2',[actor.id,account.app_id]);
  await audit(tx,actor,'bind','wechat_account',actor.id,null,{bound:true});
  return 'bound';
 });}catch(error:any){
  if(error.code==='23505')throw new ConflictException('此微信已绑定本组织中的其他账号，请先在原账号解除绑定');
  throw error;
 }
 if(result==='expired')throw new BadRequestException('请重新生成二维码并扫码');
 if(result==='mismatch')throw new BadRequestException('确认码不正确');
 return wechatStatus(actor,channel);
}

export async function updateWechatBinding(actor:Actor,enabled:unknown,channel:WechatChannel){
 if(typeof enabled!=='boolean')throw new BadRequestException('推送设置无效');
 const account=requireOfficialAccount(channel);
 await db.transaction(async tx=>{
  const binding=await one<any>('UPDATE wechat_bindings SET enabled=$2 WHERE account_id=$1 AND app_id=$3 RETURNING binding_id',[actor.id,enabled,account.app_id],tx);
  if(!binding)throw new NotFoundException('尚未绑定微信');
  await audit(tx,actor,'update','wechat_account',actor.id,null,{enabled});
 });
 return wechatStatus(actor,channel);
}

export async function removeWechatBinding(actor:Actor,channel:WechatChannel){
 const account=requireOfficialAccount(channel);
 await db.transaction(async tx=>{
  const binding=await one<any>('DELETE FROM wechat_bindings WHERE account_id=$1 AND app_id=$2 RETURNING binding_id',[actor.id,account.app_id],tx);
  await tx.query('DELETE FROM wechat_binding_requests WHERE account_id=$1 AND app_id=$2',[actor.id,account.app_id]);
  if(binding){
   await audit(tx,actor,'unbind','wechat_account',actor.id,{bound:true},null);
  }
 });
 return wechatStatus(actor,channel);
}

export function subscriptionHandshake(query:any){
 const account=requireOfficialAccount('wechat_subscription');
 return verifyWechatUrl(account,query);
}
export async function subscriptionEvent(query:any,body:unknown){
 const account=requireOfficialAccount('wechat_subscription');
 if(typeof body!=='string'||body.length>65536||/<!DOCTYPE|<!ENTITY/i.test(body))throw new ForbiddenException('公众号消息格式无效');
 const xml=decryptEvent(account,query,xmlValue(body,'Encrypt'));
 const msgType=xmlValue(xml,'MsgType').toLowerCase();
 const type=xmlValue(xml,'Event').toLowerCase();
 const openId=xmlValue(xml,'FromUserName'),officialId=xmlValue(xml,'ToUserName');
 if(!safeOpenId(openId))return 'success';
 if(msgType==='text'){
  const match=/^绑定\s+(orgb_[a-f0-9]{40})$/.exec(xmlValue(xml,'Content'));
  return match&&safeOpenId(officialId)?confirmWechatScene(account,match[1],openId,officialId):'success';
 }
 if(msgType!=='event')return 'success';
 if(type.startsWith('subscribe_msg_')){
  await updateWechatSubscription(account,openId,type,xml);
  return 'success';
 }
 if(type==='templatesendjobfinish'){
  const messageId=xmlValue(xml,'MsgID')||xmlValue(xml,'MsgId');
  if(!/^\d{1,30}$/.test(messageId))return 'success';
  const delivered=xmlValue(xml,'Status').toLowerCase()==='success';
  await db.query(`INSERT INTO wechat_receipts(app_id,message_id,delivered) VALUES($1,$2,$3) ON CONFLICT(app_id,message_id) DO NOTHING`,
    [account.app_id,messageId,delivered]);
  return 'success';
 }
 if(type==='subscribe'||type==='unsubscribe')await setFollowing(account.app_id,openId,type==='subscribe');
 if(!['subscribe','scan'].includes(type)||!safeOpenId(officialId))return 'success';
 const scene=xmlValue(xml,'EventKey').replace(/^qrscene_/,'');
 if(!/^orgb_[a-f0-9]{40}$/.test(scene))return 'success';
 return confirmWechatScene(account,scene,openId,officialId);
}

async function setFollowing(app:string,openId:string,following:boolean){
  await db.transaction(async tx=>{
   await one<any>('UPDATE wechat_bindings SET subscribed=$3 WHERE app_id=$1 AND open_id=$2 RETURNING binding_id',[app,openId,following],tx);
   if(!following){
    await tx.query('DELETE FROM wechat_binding_requests WHERE app_id=$1 AND candidate=$2',[app,openId]);
   }
  });
 }

async function confirmWechatScene(account:OfficialAccount,scene:string,openId:string,officialId:string){
 const row=await one(`UPDATE wechat_binding_requests SET candidate=$3 WHERE scene=$1 AND app_id=$2 AND expires_at>now()
   AND attempts<5 AND (candidate IS NULL OR candidate=$3) RETURNING account_id`,[scene,account.app_id,openId]);
 if(!row)return 'success';
 const label=(organizationSettings()?.name||'').replaceAll(']]>','] ] >');
 const code=confirmCode(scene,openId),timestamp=Math.floor(Date.now()/1000);
 return encryptWechatReply(account,`<xml><ToUserName><![CDATA[${openId}]]></ToUserName><FromUserName><![CDATA[${officialId}]]></FromUserName><CreateTime>${timestamp}</CreateTime><MsgType><![CDATA[text]]></MsgType><Content><![CDATA[${label?label+" · ":""}绑定确认码：${code}。请返回工作台输入，五分钟内有效。]]></Content></xml>`);
}

async function updateWechatSubscription(account:OfficialAccount,openId:string,event:string,xml:string){
 const templates=new Set(Object.values(account.templates).map(template=>template.id));
 const timestamp=Number(xmlValue(xml,'CreateTime'));
 if(!Number.isSafeInteger(timestamp)||timestamp<=0||timestamp>Date.now()/1000+300)return;
 await db.transaction(async tx=>{
  for(const [,item] of xml.matchAll(/<List>([\s\S]*?)<\/List>/g)){
   const template=xmlValue(item,'TemplateId');
   if(!templates.has(template))continue;
   if(event==='subscribe_msg_sent_event'){
    const message=xmlValue(item,'MsgID');
    if(/^\d{1,30}$/.test(message))await tx.query(`INSERT INTO wechat_receipts(app_id,message_id,delivered)
     VALUES($1,$2,$3) ON CONFLICT DO NOTHING`,[account.app_id,message,xmlValue(item,'ErrorCode')==='0']);
    continue;
   }
   const status=xmlValue(item,'SubscribeStatusString');
   const accepted=event==='subscribe_msg_popup_event'&&status==='accept';
   if(!accepted&&!(event==='subscribe_msg_change_event'&&status==='reject'))continue;
   await tx.query(`INSERT INTO wechat_subscriptions(app_id,open_id,template_id,credits,granted,occurred_at)
    VALUES($1,$2,$3,CASE WHEN $4::boolean THEN 1 ELSE 0 END,$4,$5)
    ON CONFLICT(app_id,open_id,template_id) DO UPDATE SET granted=EXCLUDED.granted,
     credits=CASE WHEN EXCLUDED.granted THEN LEAST(1000,wechat_subscriptions.credits+1) ELSE 0 END,occurred_at=EXCLUDED.occurred_at
    WHERE wechat_subscriptions.occurred_at<EXCLUDED.occurred_at OR
     (wechat_subscriptions.occurred_at=EXCLUDED.occurred_at AND NOT EXCLUDED.granted)`,[account.app_id,openId,template,accepted,timestamp]);
  }
 });
}

// The deployment bridge authenticates the gateway. It never supplies an account ID.
export async function sharedWechatEvent(event:{app:string;type:string;openId:string;scene:string;officialId:string;messageId:string;delivered:boolean}){
 const account=officialAccount('wechat_service');
 if(!account?.shared_scope||account.app_id!==event.app)return {ignored:true};
 const {type,openId,scene,officialId,messageId}=event;
 if(type==='receipt'&&/^\d{1,30}$/.test(messageId)){
  const receipt=await one(`INSERT INTO wechat_receipts(app_id,message_id,delivered)
   SELECT $1::text,$2::text,$3::boolean WHERE EXISTS(
    SELECT 1 FROM notification_channel_deliveries WHERE app_id=$1 AND message_id=$2)
   ON CONFLICT(app_id,message_id) DO NOTHING RETURNING message_id`,[account.app_id,messageId,event.delivered]);
  return {matched:!!receipt};
 }
 if(!safeOpenId(openId))return {ignored:true};
 if(type==='pair'&&safeOpenId(officialId)&&/^orgb_[a-f0-9]{40}$/.test(scene)&&scene.startsWith('orgb_'+account.shared_scope)){
  return {reply:await confirmWechatScene(account,scene,openId,officialId)};
 }
 if(type==='subscribe'||type==='unsubscribe')await setFollowing(account.app_id,openId,type==='subscribe');
 return {ok:true};
}
