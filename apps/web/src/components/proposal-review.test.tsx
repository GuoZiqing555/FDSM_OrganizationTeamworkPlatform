import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {ProposalReview} from './proposal-review';
import {api,post} from '@/lib/api';

vi.mock('@/lib/api',()=>({api:vi.fn(),post:vi.fn()}));
afterEach(()=>{cleanup();vi.clearAllMocks();});
beforeEach(()=>{vi.mocked(post).mockResolvedValue({results:[{status:'completed'}]});});
const item=(id:string,kind='task.update',risk='medium')=>({id,sequence:Number(id),kind,label:kind==='task.delete'?'移除：通知':'修改：通知',risk_level:risk,review_status:'pending',execution_status:'pending',depends_on:[99],payload:{evidence_quote:'内部来源摘录',preview:{path:['新骨营','开营仪式','通知'],hierarchy:{project:{key:'project:1',name:'新骨营'},event:{key:'event:1',name:'开营仪式'},target:{key:'task:1',name:'通知',type:'task'}},rows:[{label:kind==='task.delete'?'可见状态':'任务状态',before:kind==='task.delete'?'可见':'待办',after:kind==='task.delete'?'已移入回收站':'正在进行'}]}}});
const draft=(items:any[])=>({id:'draft',revision:7,items,assistant_meta:{version:2,summary:'这是一段重复说明',assumptions:['需要确认的假设'],remaining_goal:'后台下一步'}});

describe('concise approval review',()=>{
 it('shows hierarchy and differences once, leaving explanation folded and decisions intact',async()=>{
  vi.mocked(api).mockResolvedValue(draft([item('1')]));
  render(<ProposalReview id="draft"/>);
  await screen.findByRole('heading',{name:'通知'});
  expect(screen.getByRole('heading',{name:'新骨营'})).toBeTruthy();
  expect(screen.getByRole('heading',{name:'开营仪式'})).toBeTruthy();
  for(const text of ['修改：通知','第 7 版','原来','调整为','查看依据','内部来源摘录','后台下一步'])expect(screen.queryByText(text)).toBeNull();
  expect(screen.getByText('这是一段重复说明').closest('details')?.open).toBe(false);
  expect(screen.getAllByText('任务状态')).toHaveLength(1);
  expect(screen.getByText('待办').className).toContain('tone-red');
  expect(screen.getByText('正在进行').className).toContain('tone-yellow');
  fireEvent.click(screen.getByRole('button',{name:'采用'}));
  await waitFor(()=>expect(post).toHaveBeenCalledWith('proposals/draft/accept-execute',{item_ids:['1'],expected_revision:7},{'Idempotency-Key':expect.any(String)}));
  expect(screen.queryByRole('button',{name:'确认执行'})).toBeNull();
 });
 it('keeps destructive changes visible and supports explicit adoption of all changes',async()=>{
  vi.mocked(api).mockResolvedValue(draft([item('1'),item('2','task.delete','high')]));
  render(<ProposalReview id="draft"/>);
  await screen.findByRole('heading',{name:'通知'});
  expect(screen.getByText('操作明细').closest('details')?.open).toBe(true);
  expect(screen.getByText('移除：通知')).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'全部采纳并执行'}));
  await waitFor(()=>expect(post).toHaveBeenCalledWith('proposals/draft/accept-execute',{expected_revision:7},{'Idempotency-Key':expect.any(String)}));
 });
 it('reuses the execution key on network retry and guards double clicks',async()=>{
  vi.mocked(api).mockResolvedValue(draft([item('1')]));vi.mocked(post).mockRejectedValueOnce(new Error('网络中断'));
  render(<ProposalReview id="draft"/>);const button=await screen.findByRole('button',{name:'全部采纳并执行'});
  fireEvent.click(button);await screen.findByRole('alert');
  const first=vi.mocked(post).mock.calls[0][2];
  fireEvent.click(button);fireEvent.click(button);
  await waitFor(()=>expect(post).toHaveBeenCalledTimes(2));
  expect(vi.mocked(post).mock.calls[1][2]).toEqual(first);
 });
});
