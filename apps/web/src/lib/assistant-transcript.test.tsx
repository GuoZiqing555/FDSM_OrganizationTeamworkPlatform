import {describe,it,expect} from 'vitest';
import {transcriptSteps} from './assistant-transcript';

describe('assistant transport history',()=>{
 it('keeps milestones once even if a heartbeat replaces their original row',()=>{
  const commentary={kind:'commentary',message:'已找到开营仪式，我会核对日期。'};
  const stream={provider:{phase:'streaming',heartbeat:true},progress_key:'model:0:streaming:0',detail:'正在接收模型返回内容',message:'正在整理方案'};
  expect(transcriptSteps([
   {provider:{phase:'waiting'},message:'等待'},stream,commentary,stream,
   {provider:{phase:'received'},detail:'已收到模型响应',message:'正在整理方案'}
  ]).map(s=>s.message)).toEqual(['正在接收模型返回内容',commentary.message,'已收到模型响应']);
 });
 it('retains nonstreaming and retry explanations without hiding the action history',()=>{
  const steps=[{message:'正在查阅任务'},{provider:{phase:'buffered'},detail:'接口未提供流式内容'},{provider:{phase:'retry_wait'},detail:'连接中断，准备重试'}];
  expect(transcriptSteps(steps).map(s=>s.message)).toEqual(['正在查阅任务','接口未提供流式内容','连接中断，准备重试']);
 });
});
