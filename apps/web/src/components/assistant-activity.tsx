'use client';
import {useEffect,useState} from 'react';
import {assistantDisplayText} from '@/lib/assistant-display';

/** Counts time, not invented completion percentages or inferred model thoughts. */
export function AssistantActivity({run,disconnected=false}:{run:any;disconnected?:boolean}){
 const [now,setNow]=useState(Date.now());
 useEffect(()=>{const timer=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(timer);},[]);
 const step=run.progress?.at(-1),provider=step?.provider;
 const age=Math.max(0,now-Date.parse(step?.at||run.created_at||new Date(now).toISOString()));
 const label=step?.message||(run.status==='queued'?'请求已收到，正在排队':'正在处理你的请求');
 const stage=({context:'读取上下文',search:'检索记录',read:'读取详情',guide:'核对规则',hierarchy:'核对层级',analyse:'整理方案',explain:'处理说明',preview:'预演修改',approval:'整理审批'} as Record<string,string>)[step?.activity]||'处理中';
 const providerStage=({connecting:'请求模型',waiting:'等待模型响应',connected:'模型已响应',streaming:'接收返回内容',buffered:'等待完整结果',retry_wait:'正在重新连接',received:'核对返回结果',failed:'模型调用失败'} as Record<string,string>)[provider?.phase];
 const waited=Math.floor(((provider?.attemptElapsedMs??provider?.elapsedMs??0)+age)/1000);
 let detail=step?.detail||`当前步骤已持续 ${Math.floor(age/1000)} 秒`;
 if(disconnected)detail='暂时无法获取最新进度，以下为最后收到的状态；后台处理可能仍在继续';
 else if(provider?.phase==='retry_wait')detail=`${provider.reason||'模型服务暂未恢复'} · ${Math.max(0,Math.ceil(((provider.retryAt||now)-now)/1000))} 秒后重连（${provider.attempt}/${provider.maxAttempts}）`;
 else if(provider?.phase==='waiting'||provider?.phase==='connecting')detail=`尚未收到模型服务响应${provider.attempt?` · 重连 ${provider.attempt}/${provider.maxAttempts}`:''} · 本轮已等待 ${waited} 秒${waited>=30?'；可能是网络或模型服务等待，尚不能确认连接失败':''}`;
 else if(['connected','streaming','buffered'].includes(provider?.phase)){
  const idle=provider.lastDataAt?Math.max(0,Math.floor((now-provider.lastDataAt)/1000)):null;
  detail=`${step.detail||'模型服务已响应'} · 本轮已用时 ${waited} 秒${idle!==null&&idle>=15?` · ${idle} 秒未收到新数据`:''}`;
 }
 const elapsed=Math.max(0,Math.floor((now-Date.parse(run.created_at||new Date(now).toISOString()))/1000));
 return <div className="aw-processing aw-live-progress" role="status" aria-live="polite"><span className="aw-processing-shapes" aria-hidden="true"><i/><i/><i/></span><div className="aw-live-content"><div className="aw-live-meta"><strong>{disconnected?'进度连接中断':run.status==='queued'?'等待处理':providerStage||stage}</strong><span aria-live="off">本次已用时 {elapsed} 秒</span></div><p>{assistantDisplayText(label)}</p><small aria-live="off">{assistantDisplayText(detail)}</small></div></div>;
}
