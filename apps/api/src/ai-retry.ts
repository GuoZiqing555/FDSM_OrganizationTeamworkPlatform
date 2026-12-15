import {APIConnectionError,APIConnectionTimeoutError,APIUserAbortError} from 'openai';

export const MAX_AI_RECONNECT_ATTEMPTS=5;
export const AI_ATTEMPT_TIMEOUT_MS=120000;
const retryStatuses=new Set([408,409,425,429,500,502,503,504]);
const connectionCodes=new Set(['ECONNRESET','ETIMEDOUT','ECONNREFUSED','EAI_AGAIN','ENOTFOUND','ENETUNREACH','UND_ERR_CONNECT_TIMEOUT','UND_ERR_SOCKET','ERR_SOCKET_TIMEOUT']);
const publicCodes=new Set(['insufficient_quota','billing_hard_limit_reached','context_length_exceeded','invalid_api_key','model_not_found','server_error','rate_limit_exceeded','max_output_tokens']);
export type AITransportPhase='connected'|'streaming'|'buffered';
export type AIRequestNotice={phase:'connecting'|'waiting'|AITransportPhase|'retry_wait'|'received'|'failed';attempt:number;maxAttempts:number;elapsedMs:number;attemptElapsedMs?:number;lastDataAt?:number;heartbeat?:boolean;delayMs:number;retryAt?:number;reason?:string;status?:number;code?:string|null};
export function classifyAIError(error:any){
 const status=Number(error?.status||0),raw=String(error?.code||error?.cause?.code||error?.error?.code||'');
 const code=publicCodes.has(raw)?raw:connectionCodes.has(raw.toUpperCase())?raw.toUpperCase():null;
 const quota=code==='insufficient_quota'||code==='billing_hard_limit_reached';
 const timeout=error instanceof APIConnectionTimeoutError||code==='ETIMEDOUT'||code==='UND_ERR_CONNECT_TIMEOUT';
 const connection=error instanceof APIConnectionError||code!==null&&connectionCodes.has(code);
 const retryable=error?.message!=='ASSISTANT_CANCELLED'&&!(error instanceof APIUserAbortError)&&!quota&&(retryStatuses.has(status)||!status&&connection);
 const reason=quota?'模型账户额度不足':timeout?'等待模型响应超时':connection?'与模型服务的连接中断':status===401||status===403?'模型密钥或访问权限无效':status===404?'模型或接口地址不存在':code==='context_length_exceeded'?'资料超过模型上下文限制':status===400||status===422?'模型不接受本次请求参数':status===429?'模型服务限流':status>=500?'模型服务暂时不可用':'模型接口返回异常';
 return {status,code,retryable,reason};
}
export function retryDelay(error:any,attempt:number){
 const header=error?.headers?.get?.('retry-after'),ms=error?.headers?.get?.('retry-after-ms');
 const advised=ms!==null&&ms!==undefined?Number(ms):header!==null&&header!==undefined?(Number.isFinite(Number(header))?Number(header)*1000:Date.parse(header)-Date.now()):NaN;
 return Math.min(60000,Math.max(500,Number.isFinite(advised)&&advised>0?advised:500*2**(attempt-1)));
}
export class AIRequestFailure extends Error{
 constructor(public detail:ReturnType<typeof classifyAIError>,public retry_count:number){super(`${detail.reason}${retry_count?`，已重新连接 ${retry_count} 次仍未恢复`:'，请检查模型设置或稍后重试'}`);}
}

/** Only retries the same model request, never replays tools or approved mutations. */
export async function requestWithReconnect<T>(call:(signal:AbortSignal,transport:(phase:AITransportPhase)=>Promise<void>)=>Promise<T>,observer?:(notice:AIRequestNotice)=>Promise<void>,shouldStop?:()=>Promise<boolean>):Promise<T>{
 const controller=new AbortController(),started=Date.now();let attempt=0,stage:AIRequestNotice['phase']='connecting',retryAt:number|undefined,attemptStarted=started,lastDataAt:number|undefined;
 let updates=Promise.resolve(),busy=false;
 const emit=(notice:AIRequestNotice)=>{updates=updates.then(()=>observer?.(notice));return updates;};
 const notice=(phase:AIRequestNotice['phase'],extra:Partial<AIRequestNotice>={}):AIRequestNotice=>({phase,attempt,maxAttempts:MAX_AI_RECONNECT_ATTEMPTS,elapsedMs:Date.now()-started,attemptElapsedMs:Date.now()-attemptStarted,lastDataAt,delayMs:retryAt?Math.max(0,retryAt-Date.now()):0,...(retryAt?{retryAt}:{}),...extra});
 const aborted=new Promise<never>((_,reject)=>controller.signal.addEventListener('abort',()=>reject(controller.signal.reason),{once:true}));
 // Attach a handler before the first operation, including cancellation during an observer.
 void aborted.catch(()=>{});
 const timer=observer?setInterval(()=>{
  if(busy||stage==='received'||stage==='failed')return;busy=true;
  void emit(notice(stage==='connecting'?'waiting':stage,{heartbeat:true,...(stage==='retry_wait'?{attempt:attempt+1}:{})})).catch(error=>controller.abort(error)).finally(()=>{busy=false;});
 },8000):undefined;timer?.unref();
 let stopping=false,stopTimer:NodeJS.Timeout|undefined;
 if(shouldStop){let checking=false;stopTimer=setInterval(()=>{if(checking)return;checking=true;void shouldStop().then(stop=>{if(stop&&!stopping){stopping=true;controller.abort(new Error('ASSISTANT_CANCELLED'));}}).catch(()=>{}).finally(()=>{checking=false;});},1000);stopTimer.unref();}
 try{
  for(attempt=0;attempt<=MAX_AI_RECONNECT_ATTEMPTS;attempt++){
   if(await shouldStop?.())throw new Error('ASSISTANT_CANCELLED');
   stage='connecting';retryAt=undefined;lastDataAt=undefined;attemptStarted=Date.now();await emit(notice('connecting'));
   if(controller.signal.aborted)throw controller.signal.reason;
   let response:T;
   const currentAttempt=attempt;
   const transport=async(phase:AITransportPhase)=>{
    if(controller.signal.aborted||currentAttempt!==attempt||['retry_wait','received','failed'].includes(stage))return;
    lastDataAt=Date.now();
    // Heartbeats carry the latest receipt time. Persist transitions only, not every token.
    if(stage===phase)return;
    stage=phase;await emit(notice(phase));
   };
   try{stage='waiting';response=await Promise.race([call(controller.signal,transport),aborted]);}
   catch(error){
    if(controller.signal.aborted)throw controller.signal.reason;
    const detail=classifyAIError(error);
    if(!detail.retryable||attempt===MAX_AI_RECONNECT_ATTEMPTS){stage='failed';await emit(notice('failed',detail));throw new AIRequestFailure(detail,attempt);}
    const delayMs=retryDelay(error,attempt+1);stage='retry_wait';retryAt=Date.now()+delayMs;
    await emit(notice('retry_wait',{...detail,attempt:attempt+1,delayMs}));
    let pause:NodeJS.Timeout|undefined;
    try{await Promise.race([new Promise<void>(resolve=>{pause=setTimeout(resolve,delayMs);}),aborted]);}finally{if(pause)clearTimeout(pause);}
    continue;
   }
   if(controller.signal.aborted)throw controller.signal.reason;
   if(await shouldStop?.())throw new Error('ASSISTANT_CANCELLED');
   stage='received';await emit(notice('received'));return response;
  }
  throw new Error('AI_RETRY_LIMIT');
 }finally{if(timer)clearInterval(timer);if(stopTimer)clearInterval(stopTimer);await updates.catch(()=>{});}
}

export function aiRequestMessage(notice:AIRequestNotice){
 const retry=notice.attempt?`（重连 ${notice.attempt}/${notice.maxAttempts}）`:'';
 if(notice.phase==='connecting')return `${notice.attempt?'正在重新连接模型':'正在请求模型分析'}${retry}`;
 if(notice.phase==='waiting')return `尚未收到模型服务响应${retry} · 本轮已等待 ${Math.floor((notice.attemptElapsedMs??notice.elapsedMs)/1000)} 秒`;
 if(notice.phase==='connected')return `模型服务已响应，等待生成内容${retry}`;
 if(notice.phase==='streaming')return `正在接收模型返回内容${retry}`;
 if(notice.phase==='buffered')return `当前模型接口未提供流式内容，等待完整结果${retry}`;
 if(notice.phase==='retry_wait')return `${notice.reason||'模型连接暂未恢复'}，${Math.ceil(notice.delayMs/1000)} 秒后重连（${notice.attempt}/${notice.maxAttempts}）`;
 if(notice.phase==='received')return notice.attempt?'模型连接已恢复，正在核对返回结果':'已收到模型响应，正在核对返回结果';
 return notice.reason||'模型调用未完成';
}
