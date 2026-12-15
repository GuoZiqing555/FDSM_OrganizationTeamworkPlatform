import {afterEach,describe,expect,it} from 'vitest';
import {cleanup,render,screen} from '@testing-library/react';
import {formatApprovalValue} from '@/lib/approval-values';
import {ApprovalValue} from './approval-value';
import {ProposalContent} from './proposal-content';
import {transcriptSteps} from '@/lib/assistant-transcript';
import {mergedRows} from '@/lib/proposal-groups';
afterEach(cleanup);
describe('readable approvals and complete activity history',()=>{
 it('shows a readable date range and clock with separate certainty badges',()=>{
  const spec={date:{value:'2026-11-12',certainty:'tentative'},end_date:{value:'2026-11-13'},time_of_day:{start:'14:00',end:'16:00',certainty:'confirmed'},timezone:'Asia/Shanghai'};
  const row={label:'活动时间',before:'未设置',after:'RAW',value_type:'time',after_value:spec};
  const {container}=render(<ApprovalValue row={row} side="after"/>);
  expect(screen.getByText('2026年11月12日 — 2026年11月13日')).toBeTruthy();expect(screen.getByText('14:00–16:00')).toBeTruthy();
  expect(screen.getByText('暂定').className).toContain('tone-yellow');expect(screen.getByText('已确定').className).toContain('tone-blue');expect(container.textContent).not.toMatch(/timezone|Shanghai|确定程度|RAW/);
 });
 it('supports all four badge colors with meaningful text',()=>{
  expect(formatApprovalValue('time',{date:{value:null,certainty:'unknown'}})[0]).toMatchObject({badge:'未定',tone:'red'});
  expect(formatApprovalValue('time',{mode:'none'})[0]).toMatchObject({badge:'不设时间',tone:'gray'});
  expect(formatApprovalValue('location',{value:'A楼',certainty:'tentative'})[0]).toMatchObject({text:'A楼',tone:'yellow'});
  expect(formatApprovalValue('time',{date:{value:'2026-11-12',certainty:'confirmed'}})[0]).toMatchObject({tone:'blue'});
 });
 it('keeps deadline rules and tentative prose without internal fields',()=>{
  expect(formatApprovalValue('deadline',{mode:'relative',offset_days:-7,effective_date:'2026-11-05',certainty:'tentative',locked:false})[0]).toMatchObject({text:'2026年11月5日',hint:'活动前 7 天',tone:'yellow'});
  expect(formatApprovalValue('time',{date:{value:null,certainty:'unknown'},original_text:'11月中旬'})[0].text).toBe('11月中旬');
  expect(formatApprovalValue('deadline',{mode:'relative',offset_days:-7,effective_date:'2026-11-05',locked:true})[0].hint).toContain('固定日期，不随活动调整');
 });
 it('uses a creation summary rather than nonexistent-before comparisons even in item details',()=>{
  render(<ProposalContent item={{kind:'task.create',payload:{preview:{path:['新骨营','开营','通知'],rows:[{label:'任务名称',before:'未创建',after:'通知'},{label:'通知内容 · 内容',before:'未创建',after:'周五参加开营'}]}}}}/>);
  expect(screen.queryByText('任务名称')).toBeNull();expect(screen.queryByText('未创建')).toBeNull();expect(screen.getByText('周五参加开营')).toBeTruthy();
 });
 it('preserves typed before and final values when merging consecutive edits',()=>{
  const rows=[{label:'活动时间',before:'A',after:'B',value_type:'time',before_value:{value:'2026-11-11'},after_value:{value:'2026-11-12'}},{label:'活动时间',before:'B',after:'C',value_type:'time',before_value:{value:'2026-11-12'},after_value:{value:'2026-11-13'}}];
  expect(mergedRows(rows.map(row=>({review_status:'pending',execution_status:'pending',row})),i=>[i.row])[0]).toMatchObject({before:'A',after:'C',before_value:{value:'2026-11-11'},after_value:{value:'2026-11-13'}});
 });
 it('keeps every process action and commentary visible in original order',()=>{
  const steps=Array.from({length:24},(_,i)=>({message:`步骤 ${i}`,kind:i%3===0?'commentary':'action'}));
  expect(transcriptSteps(steps)).toEqual(steps);
  expect(transcriptSteps([...steps,{provider:{phase:'waiting'},message:'heartbeat'},{provider:{phase:'retry_wait'},message:'重连'}])).toHaveLength(25);
 });
});
