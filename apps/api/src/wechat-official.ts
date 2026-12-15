import {createHash} from 'node:crypto';
import {ForbiddenException,ServiceUnavailableException} from '@nestjs/common';
import {config} from './config';
import {organizationSettings} from './deployed-organization';
import {channelContract,notificationConfig} from './notification-config';
import type {WechatChannel,WechatTemplate} from '../../../packages/notification-channels/types';

const apiOrigin='https://api.weixin.qq.com';
export const wechatKinds=channelContract.kinds;
export type OfficialAccount={app_id:string;app_secret:string;token:string;encoding_aes_key:string;public_origin:string;templates:Record<string,WechatTemplate>;
 shared_scope?:string;channel?:WechatChannel;display_name?:string;follow_qr_url?:string;subscription_url?:string};
export function officialAccount(channel:WechatChannel):OfficialAccount|null{
 const configured=notificationConfig();
 if(!configured)return null;
 const key=channel;
 if(key!=='wechat_subscription'&&key!=='wechat_service')return null;
 const account=configured.channels[key];
 return account?.enabled?{...account,channel:key,public_origin:configured.public_origin}:null;
}

export class WechatApiError extends Error{
 constructor(readonly code:string,readonly uncertain=false){super('公众号接口调用失败');}
}
async function request(path:string,body:unknown,accessToken?:string,method='POST'){
 const url=new URL(path,apiOrigin);
 if(accessToken)url.searchParams.set('access_token',accessToken);
 let response:Response;
 try{response=await fetch(url,{method,headers:{'content-type':'application/json'},body:method==='GET'?undefined:JSON.stringify(body),
   redirect:'error',signal:AbortSignal.timeout(7000)});}
 catch{throw new WechatApiError('connection',true);}
 if(!response.ok)throw new WechatApiError('http_'+response.status,true);
 let result;
 try{result=JSON.parse((await response.text()).replace(/("msgid"\s*:\s*)(\d+)/,'$1"$2"'));}
 catch{throw new WechatApiError('invalid_response',true);}
 if(result?.errcode)throw new WechatApiError(/^[-\d]{1,12}$/.test(String(result.errcode))?String(result.errcode):'provider_error');
 return result;
}

const tokens=new Map<string,{value:string;expires:number}>();
const requests=new Map<string,Promise<string>>();
const tokenKey=(account:OfficialAccount)=>createHash('sha256').update(account.app_id+'\0'+account.app_secret).digest('hex');
async function accessToken(account:OfficialAccount,discard?:string):Promise<string>{
 const key=tokenKey(account);
 const token=tokens.get(key);
 if(discard&&token?.value===discard)tokens.delete(key);
 else if(token&&token.expires>Date.now())return token.value;
 const inflight=requests.get(key);
 if(inflight)return inflight;
 const refreshing=request('/cgi-bin/stable_token',{grant_type:'client_credential',appid:account.app_id,secret:account.app_secret,force_refresh:false})
  .then(data=>{
   if(typeof data?.access_token!=='string'||!data.access_token||!Number.isFinite(data.expires_in))throw new WechatApiError('token_response');
   tokens.set(key,{value:data.access_token,expires:Date.now()+Math.max(0,data.expires_in-120)*1000});
   if(tokens.size>8)tokens.delete(tokens.keys().next().value!);
   return data.access_token as string;
  }).catch(error=>{throw new WechatApiError('token_'+(error instanceof WechatApiError?error.code:'unavailable'));});
 requests.set(key,refreshing);
 try{return await refreshing;}finally{if(requests.get(key)===refreshing)requests.delete(key);}
}

async function withToken(account:OfficialAccount,send:(token:string)=>Promise<any>){
 const auth=await accessToken(account);
 try{return await send(auth);}
 catch(error){
  if(!(error instanceof WechatApiError)||!['40001','40014','42001'].includes(error.code))throw error;
  return send(await accessToken(account,auth));
 }
}

export async function issueQr(account:OfficialAccount,scene:string){
 const response=await withToken(account,key=>request('/cgi-bin/qrcode/create',{expire_seconds:300,action_name:'QR_STR_SCENE',
  action_info:{scene:{scene_str:scene}}},key));
 if(typeof response?.ticket!=='string'||!response.ticket||response.ticket.length>1024)throw new WechatApiError('invalid_ticket');
 return response.ticket;
}
export async function inspectWechatChannel(channel:WechatChannel){
 if(!['wechat_subscription','wechat_service'].includes(channel))throw new ServiceUnavailableException('请选择微信渠道');
 const account=requireOfficialAccount(channel);
 const subscription=channel==='wechat_subscription';
 try{
  const result=await withToken(account,key=>request(subscription?'/wxaapi/newtmpl/gettemplate':'/cgi-bin/template/get_all_private_template',null,key,'GET'));
  const available=subscription?result?.data:result?.template_list;
  if(!Array.isArray(available))return {ok:false,reason:'模板接口未返回可用列表'};
  const problems=Object.entries(account.templates).flatMap(([kind,template])=>{
   const matched=available.find(row=>(subscription?row.priTmplId:row.template_id)===template.id);
   if(!matched)return [`${wechatKinds[kind]}的模板未在公众号中找到`];
   if(subscription&&template.reusable&&matched.type!==3)return [`${wechatKinds[kind]}的模板仅支持一次性订阅`];
   return [];
  });
  return {ok:!problems.length,reason:problems.join('；'),count:available.length};
 }catch(error){
  const code=error instanceof WechatApiError?error.code:'unavailable';
  return {ok:false,reason:'无法读取公众号模板。请检查凭证、微信接口权限和 IP 白名单。',code};
 }
}
export const qrImage=(ticket:string)=>'https://mp.weixin.qq.com/cgi-bin/showqrcode?ticket='+encodeURIComponent(ticket);
const dateFormat=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'});
const timeFormat=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
export async function pushWechat(account:OfficialAccount,openId:string,kind:string,createdAt:Date,href:string,label=wechatKinds[kind]){
 const template=account.templates[kind];
 if(!template)throw new WechatApiError('template_unavailable');
 const day=dateFormat.format(createdAt);
 const variables:Record<string,string>={'$organization':organizationSettings()?.name||'工作台','$kind':label,'$date':day,'$time':day+' '+timeFormat.format(createdAt)};
 const data=Object.fromEntries(Object.entries(template.fields).map(([key,value])=>[key,{value:value==='$kind'&&/^thing\d*$/.test(key)?Array.from(label).slice(0,20).join(''):variables[value]??value}]));
 const target=/^\/(?:notifications|(?:tasks|events|projects)\/[0-9a-f-]{36}(?:\?task=[0-9a-f-]{36})?)$/i.test(href)?href:'/notifications';
 const url=account.public_origin.replace(/\/$/,'')+target;
 const subscription=account.channel==='wechat_subscription';
 const result=await withToken(account,key=>request(subscription?'/cgi-bin/message/subscribe/bizsend':'/cgi-bin/message/template/send',
  {touser:openId,template_id:template.id,...(subscription?{page:url}:{url}),data},key));
 const messageId=String(result?.msgid??'');
 if(result?.errcode!==0||!/^\d{1,30}$/.test(messageId))throw new WechatApiError('missing_receipt_id',true);
 return messageId;
}

const wire=require('../../../packages/notification-channels/wechat-wire.cjs');
export const xmlValue:(xml:string,tag:string)=>string=wire.xmlValue;
export const encryptWechatReply:(account:OfficialAccount,xml:string)=>string=wire.encryptWechatReply;
export function verifyWechatUrl(account:OfficialAccount,query:unknown):string{
 try{return wire.verifyWechatUrl(account,query);}catch(error){throw new ForbiddenException(error instanceof Error?error.message:'公众号验证无效');}
}
export function decryptEvent(account:OfficialAccount,query:unknown,encrypted:string):string{
 try{return wire.decryptEvent(account,query,encrypted);}catch(error){throw new ForbiddenException(error instanceof Error?error.message:'公众号消息无法验证');}
}

export function requireOfficialAccount(channel:WechatChannel){
 const account=officialAccount(channel);
 if(!account)throw new ServiceUnavailableException('微信公众号尚未配置');
 return account;
}
export const bindingCodeKey=()=>config.jwtSecret;
