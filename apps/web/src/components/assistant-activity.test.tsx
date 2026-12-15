import {afterEach,describe,expect,it,vi} from 'vitest';
import {act,cleanup,render,screen} from '@testing-library/react';
import {AssistantActivity} from './assistant-activity';
afterEach(()=>{cleanup();vi.useRealTimers();});
const run=(provider?:any)=>({status:'running',created_at:'2026-10-14T10:00:00Z',progress:[{at:'2026-10-14T10:00:08Z',message:'正在匹配开营仪式下的海报任务',activity:'analyse',provider}]});
describe('assistant live activity',()=>{
 it('keeps the concrete action visible while waiting and updates elapsed time',()=>{
  vi.useFakeTimers();vi.setSystemTime(new Date('2026-10-14T10:00:08Z'));
  render(<AssistantActivity run={run({phase:'waiting',elapsedMs:8000,attempt:0,maxAttempts:5})}/>);
  expect(screen.getByText('正在匹配开营仪式下的海报任务')).toBeTruthy();expect(screen.getByText(/已等待 8 秒/)).toBeTruthy();
  act(()=>vi.advanceTimersByTime(2000));expect(screen.getByText(/已等待 10 秒/)).toBeTruthy();expect(screen.getByText('本次已用时 10 秒')).toBeTruthy();
 });
 it('shows countdown and retry limit alongside the current action',()=>{
  vi.useFakeTimers();vi.setSystemTime(new Date('2026-10-14T10:00:08Z'));
  render(<AssistantActivity run={run({phase:'retry_wait',retryAt:Date.now()+3000,attempt:2,maxAttempts:5,reason:'连接中断'})}/>);
  expect(screen.getByText('正在匹配开营仪式下的海报任务')).toBeTruthy();expect(screen.getByText(/3 秒后重连（2\/5）/)).toBeTruthy();
  act(()=>vi.advanceTimersByTime(1000));expect(screen.getByText(/2 秒后重连/)).toBeTruthy();
 });
 it('labels disconnected content as last known status without pretending to have updates',()=>{
  render(<AssistantActivity run={run()} disconnected/>);
  expect(screen.getByText('进度连接中断')).toBeTruthy();expect(screen.getByText(/最后收到的状态/)).toBeTruthy();
 });
 it('distinguishes queued requests from active processing',()=>{
  render(<AssistantActivity run={{status:'queued',progress:[],created_at:new Date().toISOString()}}/>);
  expect(screen.getByText('等待处理')).toBeTruthy();expect(screen.getByText('请求已收到，正在排队')).toBeTruthy();
 });
 it('distinguishes received stream data from waiting for the first response',()=>{
  vi.useFakeTimers();vi.setSystemTime(new Date('2026-10-14T10:00:28Z'));
  render(<AssistantActivity run={run({phase:'streaming',elapsedMs:88000,attemptElapsedMs:8000,lastDataAt:Date.parse('2026-10-14T10:00:10Z'),attempt:1,maxAttempts:5})}/>);
  expect(screen.getByText('接收返回内容')).toBeTruthy();expect(screen.getByText(/本轮已用时 28 秒/)).toBeTruthy();expect(screen.getByText(/18 秒未收到新数据/)).toBeTruthy();
  expect(screen.queryByText(/尚未收到模型服务响应/)).toBeNull();
 });
 it('does not present a slow first response as a confirmed network failure',()=>{
  vi.useFakeTimers();vi.setSystemTime(new Date('2026-10-14T10:00:38Z'));
  render(<AssistantActivity run={run({phase:'waiting',elapsedMs:8000})}/>);
  expect(screen.getByText(/尚不能确认连接失败/)).toBeTruthy();
 });
});
