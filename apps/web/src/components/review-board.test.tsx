import {afterEach,beforeEach,it,expect,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import ReviewBoardPage from '../app/review-board/page';
import {api,post} from '@/lib/api';
vi.mock('@/lib/api',()=>({api:vi.fn(),post:vi.fn()}));
vi.mock('./shell',()=>({Shell:({children}:any)=><main>{children}</main>,Empty:({title}:any)=><p>{title}</p>}));
const row=(id:string,can_process:boolean)=>({round_id:id,task_id:id,project_name:'新骨营',event_name:'开营仪式',task_title:id,component_label:'送审',submitter_name:'小王',status:'pending',created_at:'2026-10-15T01:00:00Z',href:'/events/event?task='+id,recipients:[{account_id:'teacher',display_name:'王老师',decision:'pending'}],can_process});
beforeEach(()=>{vi.clearAllMocks();vi.spyOn(window,'confirm').mockReturnValue(true);vi.mocked(api).mockResolvedValue({items:[row('通知',true),row('海报',false)],total:2,page:0,has_more:false});vi.mocked(post).mockResolvedValue({undone:true});});
afterEach(()=>{cleanup();vi.restoreAllMocks();});
it('shows the shared table but only the sender has a withdrawal control',async()=>{
 render(<ReviewBoardPage/>);await screen.findByRole('table');
 const notice=screen.getByText('通知 · 送审').closest('tr')!,poster=screen.getByText('海报 · 送审').closest('tr')!;
 expect(within(notice).getByRole('button',{name:'撤回送审'})).toBeTruthy();expect(within(poster).queryByRole('button')).toBeNull();
 vi.mocked(api).mockResolvedValue({items:[row('海报',false)],total:1,page:0,has_more:false});
 fireEvent.click(within(notice).getByRole('button',{name:'撤回送审'}));
 await waitFor(()=>expect(post).toHaveBeenCalledWith('tasks/通知/reviews/通知/withdraw'));
 await waitFor(()=>expect(screen.queryByText('通知 · 送审')).toBeNull());
});
it('filters on the server and reloads when returning to the page',async()=>{
 render(<ReviewBoardPage/>);await screen.findByRole('table');
 fireEvent.change(screen.getByLabelText('筛选审核状态'),{target:{value:'completed'}});
 await waitFor(()=>expect(api).toHaveBeenCalledWith('review-board?page=0&status=completed'));
 const calls=vi.mocked(api).mock.calls.length;fireEvent(window,new Event('focus'));
 await waitFor(()=>expect(api).toHaveBeenCalledTimes(calls+1));
});
