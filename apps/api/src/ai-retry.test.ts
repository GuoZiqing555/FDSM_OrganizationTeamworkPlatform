import {afterEach,describe,expect,it,vi} from 'vitest';
import {APIConnectionError,APIConnectionTimeoutError,APIUserAbortError} from 'openai';
import {classifyAIError,requestWithReconnect,retryDelay,AIRequestFailure,AIRequestNotice} from './ai-retry';

afterEach(()=>vi.useRealTimers());
describe('model transport recovery',()=>{
 it('recognizes actual SDK network/timeout errors even without an error code',()=>{
  expect(classifyAIError(new APIConnectionError({})).retryable).toBe(true);
  expect(classifyAIError(new APIConnectionTimeoutError()).retryable).toBe(true);
  expect(classifyAIError(new APIUserAbortError()).retryable).toBe(false);
 });
 it.each([400,401,403,404,422])('does not retry permanent HTTP %i errors',async status=>{
  const call=vi.fn().mockRejectedValue({status,message:'contains a secret key'});
  const error=await requestWithReconnect(call).catch(e=>e);
  expect(error).toBeInstanceOf(AIRequestFailure);expect(error.retry_count).toBe(0);expect(call).toHaveBeenCalledTimes(1);expect(error.message).not.toContain('secret');
 });
 it('does not retry exhausted credit disguised as a rate limit',()=>{
  expect(classifyAIError({status:429,code:'insufficient_quota'}).retryable).toBe(false);
  expect(classifyAIError({status:429,code:'rate_limit_exceeded'}).retryable).toBe(true);
 });
 it('preserves the request after a transient failure and reports recovery',async()=>{
  vi.useFakeTimers();const notices:AIRequestNotice[]=[],result={output_text:'ok'};
  const call=vi.fn().mockRejectedValueOnce({status:503}).mockResolvedValue(result);
  const done=requestWithReconnect(call,async n=>{notices.push(n);});await vi.runAllTimersAsync();
  expect(await done).toBe(result);expect(call).toHaveBeenCalledTimes(2);expect(notices.some(n=>n.phase==='retry_wait'&&n.attempt===1)).toBe(true);expect(notices.at(-1)?.phase).toBe('received');
 });
 it('performs at most five reconnects, with a classified final error',async()=>{
  vi.useFakeTimers();const notices:AIRequestNotice[]=[],call=vi.fn().mockRejectedValue(new APIConnectionTimeoutError());
  const done=requestWithReconnect(call,async n=>{notices.push(n);}).catch(e=>e);await vi.runAllTimersAsync();
  const error=await done;expect(error.retry_count).toBe(5);expect(call).toHaveBeenCalledTimes(6);expect(notices.filter(n=>n.phase==='connecting').map(n=>n.attempt)).toEqual([0,1,2,3,4,5]);
 });
 it('reports a slow in-flight request every eight seconds',async()=>{
  vi.useFakeTimers();const notices:AIRequestNotice[]=[];let finish!:(value:string)=>void;
  const done=requestWithReconnect(()=>new Promise<string>(resolve=>{finish=resolve;}),async n=>{notices.push(n);});
  await vi.advanceTimersByTimeAsync(17000);expect(notices.filter(n=>n.phase==='waiting').map(n=>n.elapsedMs)).toEqual([8000,16000]);
  finish('ok');expect(await done).toBe('ok');expect(vi.getTimerCount()).toBe(0);
 });
 it('keeps streaming state in heartbeats without persisting every chunk',async()=>{
  vi.useFakeTimers();const notices:AIRequestNotice[]=[];let finish!:(value:string)=>void;
  const done=requestWithReconnect(async(_signal,transport)=>{
   await transport('connected');await transport('streaming');
   for(let n=0;n<100;n++)await transport('streaming');
   return new Promise<string>(resolve=>{finish=resolve;});
  },async n=>{notices.push(n);});
  await vi.advanceTimersByTimeAsync(17000);
  expect(notices.filter(n=>n.phase==='streaming'&&!n.heartbeat)).toHaveLength(1);
  expect(notices.filter(n=>n.heartbeat).map(n=>n.phase)).toEqual(['streaming','streaming']);
  expect(notices.some(n=>n.phase==='waiting')).toBe(false);
  finish('ok');expect(await done).toBe('ok');expect(vi.getTimerCount()).toBe(0);
 });
 it('resets transport state and per-attempt clock after reconnecting',async()=>{
  vi.useFakeTimers();const notices:AIRequestNotice[]=[];let calls=0,finish!:(value:string)=>void;
  const done=requestWithReconnect(async(_signal,transport)=>{
   if(++calls===1){await transport('streaming');throw new APIConnectionError({});}
   return new Promise<string>(resolve=>{finish=resolve;});
  },async n=>{notices.push(n);});
  await vi.advanceTimersByTimeAsync(8000);
  const waiting=notices.find(n=>n.phase==='waiting');
  expect(waiting).toMatchObject({attempt:1,attemptElapsedMs:7500,elapsedMs:8000});expect(waiting?.lastDataAt).toBeUndefined();
  finish('ok');expect(await done).toBe('ok');
 });
 it('aborts a hanging network request when the run is cancelled',async()=>{
  vi.useFakeTimers();let signal:AbortSignal|undefined;
  const call=vi.fn((s:AbortSignal)=>{signal=s;return new Promise(()=>{});});
  const done=requestWithReconnect(call,async n=>{if(n.phase==='waiting')throw Error('ASSISTANT_CANCELLED');}).catch(e=>e);
  await vi.advanceTimersByTimeAsync(8000);expect((await done).message).toBe('ASSISTANT_CANCELLED');expect(signal?.aborted).toBe(true);expect(call).toHaveBeenCalledTimes(1);expect(vi.getTimerCount()).toBe(0);
 });
 it('does not issue the next call after cancellation during backoff',async()=>{
  vi.useFakeTimers();const call=vi.fn().mockRejectedValue({status:503});
  const done=requestWithReconnect(call,async n=>{if(n.phase==='connecting'&&n.attempt===1)throw Error('ASSISTANT_CANCELLED');}).catch(e=>e);
  await vi.runAllTimersAsync();expect((await done).message).toBe('ASSISTANT_CANCELLED');expect(call).toHaveBeenCalledTimes(1);
 });
 it('interrupts a long backoff as soon as durable cancellation is observed',async()=>{
  vi.useFakeTimers();let stopped=false;const call=vi.fn().mockRejectedValue({status:503,headers:new Headers({'retry-after':'60'})});
  const done=requestWithReconnect(call,undefined,async()=>stopped).catch(e=>e);
  await vi.advanceTimersByTimeAsync(100);stopped=true;await vi.advanceTimersByTimeAsync(1000);
  expect((await done).message).toBe('ASSISTANT_CANCELLED');expect(call).toHaveBeenCalledTimes(1);expect(vi.getTimerCount()).toBe(0);
 });
 it('honors bounded Retry-After advice and exponential backoff',()=>{
  expect(retryDelay({},1)).toBe(500);expect(retryDelay({},5)).toBe(8000);
  expect(retryDelay({headers:new Headers({'retry-after':'3'})},1)).toBe(3000);
  expect(retryDelay({headers:new Headers({'retry-after-ms':'700000'})},1)).toBe(60000);
 });
 it('does not contact the model when cancellation was already recorded',async()=>{
  const call=vi.fn();
  await expect(requestWithReconnect(call,undefined,async()=>true)).rejects.toThrow('ASSISTANT_CANCELLED');
  expect(call).not.toHaveBeenCalled();
 });
 it('discards a fast response if cancellation arrives before the polling timer',async()=>{
  let stopped=false;const observer=vi.fn();
  const call=vi.fn(async()=>{stopped=true;return {output_text:'late result'};});
  await expect(requestWithReconnect(call,observer,async()=>stopped)).rejects.toThrow('ASSISTANT_CANCELLED');
  expect(observer.mock.calls.some(([notice])=>notice.phase==='received')).toBe(false);
  expect(call).toHaveBeenCalledTimes(1);
 });
});
