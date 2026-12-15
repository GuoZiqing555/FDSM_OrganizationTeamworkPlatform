import {afterEach,describe,it,expect,vi} from 'vitest';
import {cleanup,render,screen,fireEvent,waitFor} from '@testing-library/react';
import {ApprovalInlineField} from './approval-inline-field';
afterEach(cleanup);
describe('inline approval editing',()=>{
 it('opens at the original text and saves on leaving the field',async()=>{
  const onSave=vi.fn().mockResolvedValue(undefined),edit={field:'title',value:'通知',item_id:'one'};
  render(<ApprovalInlineField label="任务名称" edit={edit} onSave={onSave}>通知</ApprovalInlineField>);
  fireEvent.click(screen.getByText('通知'));const input=screen.getByRole('textbox');fireEvent.change(input,{target:{value:'开营通知'}});fireEvent.blur(input);
  await waitFor(()=>expect(onSave).toHaveBeenCalledWith(edit,'开营通知'));expect(screen.queryByRole('dialog')).toBeNull();
 });
 it('keeps unsaved content and error on conflict, and Escape cancels',async()=>{
  const onSave=vi.fn().mockRejectedValue(new Error('草案已更新，请刷新'));
  render(<ApprovalInlineField label="文字" edit={{field:'notes',value:'原文',item_id:'one'}} onSave={onSave}>原文</ApprovalInlineField>);
  fireEvent.click(screen.getByText('原文'));fireEvent.change(screen.getByRole('textbox'),{target:{value:'新内容'}});fireEvent.click(screen.getByText('完成'));
  await waitFor(()=>expect(screen.getByRole('alert').textContent).toContain('草案已更新'));expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('新内容');
  fireEvent.keyDown(screen.getByRole('textbox'),{key:'Escape'});expect(screen.queryByRole('textbox')).toBeNull();
 });
 it('edits event date and time in place without clearing the other parts',async()=>{
  const onSave=vi.fn().mockResolvedValue(undefined),value={date:{value:'2026-11-12',certainty:'confirmed'},time_of_day:{start:'14:00',end:'16:00',certainty:'tentative'}};
  render(<ApprovalInlineField label="活动时间" edit={{field:'time_spec',value,item_id:'one'}} onSave={onSave}>原时间</ApprovalInlineField>);
  fireEvent.click(screen.getByText('原时间'));fireEvent.change(screen.getByLabelText('开始时间'),{target:{value:'15:00'}});fireEvent.click(screen.getByText('完成'));
  await waitFor(()=>expect(onSave).toHaveBeenCalled());expect(onSave.mock.calls[0][1]).toMatchObject({date:value.date,time_of_day:{start:'15:00',end:'16:00',certainty:'tentative'}});
 });
});
