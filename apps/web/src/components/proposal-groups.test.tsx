import {afterEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import {groupProposal,mergedRows} from '@/lib/proposal-groups';
import {ProposalGroups} from './proposal-groups';
import {proposalRows} from './proposal-content';
import {activeNavigation,pageCrumbs} from '@/lib/navigation';
afterEach(cleanup);
const item=(id:string,before='待办',after='正在进行',extra:any={})=>({id,sequence:Number(id),kind:'task.update',label:'修改：通知',review_status:'pending',execution_status:'pending',risk_level:'medium',payload:{preview:{path:['新骨营','开营仪式','通知'],hierarchy:{project:{key:'project:p1',name:'新骨营',semester:'26年秋季学期'},event:{key:'event:e1',name:'开营仪式'},target:{key:'task:t1',type:'task',name:'通知'}},rows:[{label:'任务状态',before,after}]}},...extra});
describe('approval hierarchy',()=>{
 it('groups one object and merges consecutive field changes',()=>{
  const items=[item('1'),item('2','正在进行','已完成')];
  expect(groupProposal(items)[0].events[0].groups).toHaveLength(1);
  expect(mergedRows(items,proposalRows)[0]).toMatchObject({label:'任务状态',before:'待办',after:'已完成',status:'pending:pending',isNew:false});
 });
 it('keeps mixed decisions and discontinuous changes distinct',()=>{
  expect(mergedRows([item('1'),item('2','正在进行','已完成',{review_status:'rejected'})],proposalRows)).toHaveLength(2);
  expect(mergedRows([item('1'),item('2','暂不考虑','已完成')],proposalRows)).toHaveLength(2);
 });
 it('does not merge same names in distinct semesters or events',()=>{
  const a=item('1'),b=item('2');b.payload.preview.hierarchy.project.key='project:p2';
  expect(groupProposal([a,b])).toHaveLength(2);
  b.payload.preview.hierarchy.project.key='project:p1';b.payload.preview.hierarchy.event.key='event:e2';
  expect(groupProposal([a,b])[0].events).toHaveLength(2);
 });
 it('preserves grouping across renames',()=>{
  const a=item('1'),b=item('2');b.payload.preview.hierarchy.target.name='开营通知';
  expect(groupProposal([a,b])[0].events[0].groups[0].name).toBe('开营通知');
 });
 it('renders layered titles and reviews an entire ordinary object without writing',()=>{
  const decide=vi.fn(),items=[item('1'),item('2','正在进行','已完成')];
  render(<ProposalGroups items={items} busy={false} decide={decide} renderItem={i=><button>修改条目 {i.id}</button>}/>);
  expect(screen.getByRole('heading',{name:'新骨营'})).toBeTruthy();
  expect(screen.getByRole('heading',{name:'开营仪式'})).toBeTruthy();
  expect(screen.getByRole('region',{name:'活动节点：开营仪式'}).className).toContain('ai-event-group');
  expect(screen.getByRole('region',{name:'任务：通知'}).className).toContain('ai-object-task');
  expect(screen.getByRole('region',{name:'活动节点：开营仪式'}).contains(screen.getByRole('region',{name:'任务：通知'}))).toBe(true);
  expect(screen.queryByText('正在进行')).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'采用'}));expect(decide).toHaveBeenCalledWith(items,'accepted');
  expect(screen.getByText(/操作明细/)).toBeTruthy();
 });
 it('does not offer group approval for high-risk operations',()=>{
  render(<ProposalGroups items={[item('1'),item('2','','',{kind:'task.delete',risk_level:'high'})]} busy={false} decide={vi.fn()} renderItem={i=><button>单独确认 {i.id}</button>}/>);
  expect(screen.queryByRole('button',{name:'采用'})).toBeNull();expect(screen.getByText('操作明细').closest('details')?.open).toBe(true);
 });
 it('keeps new-object defaults available without crowding the summary',()=>{
  const created=item('1','未创建','未关联',{kind:'task.create'});created.payload.preview.hierarchy.target.name='开营通知';created.payload.preview.rows.push({label:'任务名称',before:'未创建',after:'开营通知'});
  render(<ProposalGroups items={[created]} busy={false} decide={vi.fn()} renderItem={()=>null}/>);
  expect(screen.getByRole('heading',{name:/开营通知/})).toBeTruthy();expect(screen.getByText('其他设置')).toBeTruthy();expect(screen.queryByText('任务名称')).toBeNull();expect(screen.queryByText('未创建')).toBeNull();
  expect(screen.getByText('未关联').closest('details')?.open).toBe(false);
 });
 it('supports clicking new task names and preserves the final editing operation when merged',()=>{
  const a=item('1','未创建','通知',{kind:'task.create'});a.payload.preview.rows=[{label:'任务名称',before:'未创建',after:'通知',edit:{field:'title',value:'通知',item_id:'create'}}] as any;
  const save=vi.fn();render(<ProposalGroups items={[a]} busy={false} decide={vi.fn()} onSave={save} renderItem={()=>null}/>);
  fireEvent.click(screen.getByRole('button',{name:'修改任务名称'}));expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('通知');
  const b=item('2','通知','开营通知');b.payload.preview.rows=[{label:'任务名称',before:'通知',after:'开营通知',edit:{field:'title',value:'开营通知',item_id:'rename'}}] as any;
  expect(mergedRows([a,b],proposalRows)[0].edit?.item_id).toBe('rename');
 });
 it('only enables fields marked editable by the planner',()=>{
  const a=item('1','待办','已完成');
  const edit={field:'workspace.state',value:'done',item_id:'change-1'};
  Object.assign(a.payload.preview.rows[0],{edit});
  a.payload.preview.rows.push({label:'日期 · 截止日期',before:'未设置',after:'2026-11-12'});
  const rows=proposalRows(a);
  expect(rows[0].edit).toEqual(edit);
  expect(rows[1].edit).toBeUndefined();
 });
});
