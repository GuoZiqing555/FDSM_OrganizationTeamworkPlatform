import {requestWithReconnect,AIRequestFailure,AIRequestNotice,AI_ATTEMPT_TIMEOUT_MS} from './ai-retry';
import OpenAI,{APIConnectionTimeoutError} from 'openai';
import {consumePlannerStream,responseText} from './assistant-stream';
import {BadRequestException,ConflictException,ServiceUnavailableException} from '@nestjs/common';
import {createCipheriv,createDecipheriv,createHash,randomBytes,randomUUID} from 'node:crypto';
import {config} from './config';
import {db,many,one} from './db';
import {Actor,audit,requireRole} from './security';
import {managedOrganization} from './deployed-organization';

const encryptionKey=()=>createHash('sha256').update(process.env.AI_SETTINGS_ENCRYPTION_KEY||config.jwtSecret).digest();
function encrypt(value:string){const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',encryptionKey(),iv);return [iv.toString('base64'),Buffer.concat([cipher.update(value,'utf8'),cipher.final()]).toString('base64'),cipher.getAuthTag().toString('base64')].join('.');}
function decrypt(value:string){if(!value)return '';const [iv,data,tag]=value.split('.');const cipher=createDecipheriv('aes-256-gcm',encryptionKey(),Buffer.from(iv,'base64'));cipher.setAuthTag(Buffer.from(tag,'base64'));return Buffer.concat([cipher.update(Buffer.from(data,'base64')),cipher.final()]).toString('utf8');}
export async function aiSettings(){const row=managedOrganization?null:await one<any>('SELECT * FROM ai_settings WHERE id=1');return row?{base_url:row.base_url,api_key:decrypt(row.api_key_encrypted),model:row.model,version:row.version,source:'database'}:{base_url:config.aiBaseUrl||'https://api.openai.com/v1',api_key:config.aiKey,model:config.aiModel,version:0,source:'environment'};}
export async function publicAISettings(actor:Actor){requireRole(actor,'admin');const {api_key,...rest}=await aiSettings();return {...rest,has_key:!!api_key};}
function validateURL(value:any){let u:URL;try{u=new URL(String(value));}catch{throw new BadRequestException('请输入完整的 API base_url');}if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.search||u.hash)throw new BadRequestException('base_url 仅支持不含账号、查询参数或片段的 HTTP(S) 地址');return u.toString().replace(/\/$/,'');}
export async function saveAISettings(actor:Actor,body:any){
 requireRole(actor,'admin');
 const base_url=validateURL(body.base_url),model=String(body.model||'').trim();
 if(!model||model.length>200)throw new BadRequestException('请输入模型名称');
 if(body.api_key!==undefined&&(typeof body.api_key!=='string'||body.api_key.length>8192))throw new BadRequestException('API key 无效');
 await db.transaction(async tx=>{
  // Serialize first-time creation as well as later updates.
  await tx.query('LOCK TABLE ai_settings IN EXCLUSIVE MODE');
  const row=await one<any>('SELECT * FROM ai_settings WHERE id=1',[],tx);
  if(body.expected_version!==(row?.version||0))throw new ConflictException('AI 配置已更新，请刷新后重试');
  const key=body.clear_api_key===true?'':body.api_key?.trim()||(row?decrypt(row.api_key_encrypted):config.aiKey);
  await tx.query('INSERT INTO ai_settings(id,base_url,api_key_encrypted,model) VALUES(1,$1,$2,$3) ON CONFLICT(id) DO UPDATE SET base_url=$1,api_key_encrypted=$2,model=$3,version=ai_settings.version+1,updated_at=now()',[base_url,encrypt(key),model]);
  await audit(tx,actor,'ai_settings_update','ai_settings','00000000-0000-4000-8000-000000000001',null,{base_url,model,key_changed:!!body.api_key||body.clear_api_key===true});
 });return publicAISettings(actor);
}
export async function aiModels(actor:Actor,draft:any={}){requireRole(actor,'admin');const s=await aiSettings();const base_url=draft.base_url?validateURL(draft.base_url):s.base_url,api_key=typeof draft.api_key==='string'&&draft.api_key.trim()?draft.api_key.trim():s.api_key;if(!api_key)throw new BadRequestException('请填写 API key');try{const page=await new OpenAI({apiKey:api_key,baseURL:base_url,timeout:20000,maxRetries:0}).models.list();return {models:page.data.map(m=>({id:m.id})).sort((a,b)=>a.id.localeCompare(b.id))};}catch{throw new BadRequestException('无法拉取模型列表，请检查地址、密钥和服务连通性');}}

/** All generation entry points share live settings and provider-reported usage. */
export async function aiResponse(actorId:string|null,purpose:string,request:any,onReconnect?:(notice:AIRequestNotice)=>Promise<void>,shouldStop?:()=>Promise<boolean>,onPublicUpdate?:(text:string)=>Promise<void>):Promise<any>{
 const s=await aiSettings();if(!s.api_key)throw new BadRequestException('尚未配置 AI 模型，请联系部署平台管理员');
 const id=randomUUID();let response:any;
 try{
  const client=new OpenAI({apiKey:s.api_key,baseURL:s.base_url,timeout:AI_ATTEMPT_TIMEOUT_MS,maxRetries:0});
  response=await requestWithReconnect(async (signal,transport)=>{
   if(!onPublicUpdate)return client.responses.create({...request,model:s.model},{signal});
   const timeout=new AbortController(),timer=setTimeout(()=>timeout.abort(),AI_ATTEMPT_TIMEOUT_MS);timer.unref();
   const combined=AbortSignal.any([signal,timeout.signal]);
   try{
    let result:any;
    try{result=await client.responses.create({...request,model:s.model,stream:true},{signal:combined}).withResponse();}
    catch(e:any){if(e.status===400&&/stream/i.test(e.message)&&/not supported|unsupported|不支持/i.test(e.message)){await transport('buffered');return await client.responses.create({...request,model:s.model},{signal:combined});}throw e;}
    // Some compatible providers ignore stream=true and return a regular JSON response.
    if(!result.response.headers.get('content-type')?.includes('text/event-stream')){await transport('buffered');const raw=await result.response.json();return {...raw,output_text:responseText(raw)};}
    await transport('connected');
    return await consumePlannerStream(result.data,onPublicUpdate,()=>transport('streaming'));
   }catch(e){if(timeout.signal.aborted&&!signal.aborted)throw new APIConnectionTimeoutError();throw e;}finally{clearTimeout(timer);}
  },onReconnect,shouldStop);
 }catch(error){
  if(!(error instanceof AIRequestFailure))throw error;
  await db.query('INSERT INTO ai_token_usage(id,actor_id,purpose,model,status) VALUES($1,$2,$3,$4,$5)',[id,actorId,purpose,s.model,'failed']);
  const failure:any=new ServiceUnavailableException(error.message);
  failure.retry_count=error.retry_count;failure.provider_reason=error.detail.reason;failure.provider_status=error.detail.status;failure.provider_code=error.detail.code;throw failure;
 }
 const u=response.usage;
 const count=(n:any)=>Number.isSafeInteger(n)&&n>=0?n:null;
 await db.query('INSERT INTO ai_token_usage(id,actor_id,purpose,model,input_tokens,output_tokens,total_tokens,cached_tokens,status) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[id,actorId,purpose,response.model||s.model,count(u?.input_tokens),count(u?.output_tokens),count(u?.total_tokens),count(u?.input_tokens_details?.cached_tokens),u?'reported':'unreported']);
 return response;
}
export async function aiUsage(actor:Actor,query:any={}){
 requireRole(actor,'admin');
 const date=(v:any)=>{if(!v)return null;if(!/^\d{4}-\d{2}-\d{2}$/.test(v)||!Number.isFinite(Date.parse(v))||new Date(v).toISOString().slice(0,10)!==v)throw new BadRequestException('日期无效');return v;};
 const from=date(query.from),to=date(query.to);if(from&&to&&from>to)throw new BadRequestException('开始日期不能晚于结束日期');
 return many(`SELECT a.id,a.display_name,a.username,COUNT(u.id)::int AS calls,COUNT(u.id) FILTER(WHERE u.status='unreported')::int AS unreported_calls,COUNT(u.id) FILTER(WHERE u.status='failed')::int AS failed_calls,COALESCE(SUM(u.input_tokens),0)::text AS input_tokens,COALESCE(SUM(u.output_tokens),0)::text AS output_tokens,COALESCE(SUM(u.total_tokens),0)::text AS total_tokens,COALESCE(SUM(u.cached_tokens),0)::text AS cached_tokens FROM accounts a LEFT JOIN ai_token_usage u ON u.actor_id=a.id AND ($1::date IS NULL OR (u.created_at AT TIME ZONE 'Asia/Shanghai')::date >= $1::date) AND ($2::date IS NULL OR (u.created_at AT TIME ZONE 'Asia/Shanghai')::date <= $2::date) GROUP BY a.id,a.display_name,a.username ORDER BY SUM(u.total_tokens) DESC NULLS LAST,a.display_name`,[from,to]);
}
