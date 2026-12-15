import {afterEach,beforeEach,describe,it,expect,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {EventDeadlineManager} from './event-deadline-manager';
import {api,patch} from '@/lib/api';
vi.mock('@/lib/api',()=>({api:vi.fn(),patch:vi.fn()}));
vi.mock('./workspace-ui',()=>({Overlay:({children,close}:any)=><div role="dialog"><button onClick={close}>关闭</button>{children}</div>}));
const fixture=()=>({event_id:'event',event_name:'开营仪式',event_version:3,today:'2026-10-14',event_date:'2026-11-30',event_end_date:'2026-12-01',rows:[
 {id:'plan',title:'策划案',version:4,date:'2026-11-30',recommended_date:'2026-11-09',manual:false,reason:'提前完成策划',certainty:'confirmed'},
 {id:'notice',title:'通知',version:1,date:'2026-11-29',recommended_date:'2026-11-20',manual:true,reason:'手动设定',certainty:'confirmed'},
]});
const close=vi.fn(),changed=vi.fn().mockResolvedValue(undefined);
const date=(name:string)=>screen.getByLabelText(`${name}截止日期`) as HTMLInputElement;
const mount=()=>render(<EventDeadlineManager eventId="event" close={close} changed={changed}/>);
beforeEach(()=>{vi.clearAllMocks();vi.mocked(api).mockResolvedValue(fixture());vi.mocked(patch).mockResolvedValue({items:[]});});
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
describe('DDL timeline controls',()=>{
 it('overlays original dots, previews recommendations and protects manual dates',async()=>{
  const {container}=mount();await screen.findByLabelText('策划案截止日期');
  const old=container.querySelector('.deadline-dot.old') as HTMLElement;
  const blue=screen.getByRole('slider',{name:'策划案新DDL'});
  expect(blue.style.left).toBe(old.style.left);const position=old.style.left;
  fireEvent.click(screen.getByRole('button',{name:'推荐 DDL'}));
  await waitFor(()=>expect(date('策划案').value).toBe('2026-11-09'));
  expect(old.style.left).toBe(position);expect(blue.style.left).not.toBe(position);
  expect(date('通知').value).toBe('2026-11-29');expect(patch).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('DDL 冗余度'),{target:{value:'100'}});
  fireEvent.click(screen.getByRole('button',{name:'应用调整'}));
  await waitFor(()=>expect(patch).toHaveBeenCalledWith('events/event/deadlines',{expected_event_version:3,redundancy:50,items:[{id:'plan',expected_version:4,date:'2026-11-09',source:'recommendation'}]}));
  await waitFor(()=>expect(close).toHaveBeenCalledTimes(1));expect(changed).toHaveBeenCalledTimes(1);
 });
 it('shows weekday, event-relative distance and a drag date tooltip',async()=>{
  vi.stubGlobal('PointerEvent',MouseEvent);
  mount();await screen.findByLabelText('策划案截止日期');
  expect(screen.getAllByText('11月30日 周一')).toHaveLength(2);
  expect(screen.getByText('活动当天 · 距今 47 天')).toBeTruthy();
  expect(screen.getByText('活动前 1 天 · 距今 46 天')).toBeTruthy();
  expect(screen.getByText('活动第 48 天开始')).toBeTruthy();
  const dot=screen.getByRole('slider',{name:'策划案新DDL'});
  vi.spyOn(dot.parentElement!,'getBoundingClientRect').mockReturnValue({left:100,width:Number(dot.getAttribute('aria-valuemax'))*10} as DOMRect);
  fireEvent.pointerDown(dot,{button:0,clientX:100});fireEvent.pointerMove(dot,{clientX:200});
  expect(screen.getByRole('tooltip').textContent).toBe('10月24日 周六');
  fireEvent.pointerUp(dot);expect(screen.queryByRole('tooltip')).toBeNull();
 });
 it('keeps local manual dates through recommendations, supports keyboard changes and undo',async()=>{
  mount();await screen.findByLabelText('策划案截止日期');
  fireEvent.change(date('策划案'),{target:{value:'2026-11-15'}});
  fireEvent.click(screen.getByRole('button',{name:'推荐 DDL'}));
  await waitFor(()=>expect(vi.mocked(api)).toHaveBeenCalledTimes(2));
  await waitFor(()=>expect((screen.getByRole('button',{name:'推荐 DDL'}) as HTMLButtonElement).disabled).toBe(false));
  expect(date('策划案').value).toBe('2026-11-15');
  fireEvent.keyDown(screen.getByRole('slider',{name:'策划案新DDL'}),{key:'ArrowLeft',shiftKey:true});
  expect(date('策划案').value).toBe('2026-11-08');
  fireEvent.click(screen.getByRole('button',{name:'撤销调整'}));expect(date('策划案').value).toBe('2026-11-30');
  expect((screen.getByRole('button',{name:'应用调整'}) as HTMLButtonElement).disabled).toBe(true);
 });
 it('preserves edits on save conflicts and asks before discarding them',async()=>{
  vi.mocked(patch).mockRejectedValue(new Error('任务已修改'));
  const confirm=vi.spyOn(window,'confirm').mockReturnValue(false);
  mount();await screen.findByLabelText('策划案截止日期');
  fireEvent.change(date('策划案'),{target:{value:'2026-11-05'}});
  fireEvent.click(screen.getByRole('button',{name:'应用调整'}));
  expect((await screen.findByRole('alert')).textContent).toContain('调整已保留');
  expect(date('策划案').value).toBe('2026-11-05');expect(close).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'关闭'}));expect(confirm).toHaveBeenCalled();expect(close).not.toHaveBeenCalled();
  confirm.mockRestore();
 });
 it('detects changed remote tasks before applying a recommendation',async()=>{
  mount();await screen.findByLabelText('策划案截止日期');
  fireEvent.change(date('策划案'),{target:{value:'2026-11-05'}});
  const newer=fixture();newer.rows[0].version++;vi.mocked(api).mockResolvedValue(newer);
  fireEvent.click(screen.getByRole('button',{name:'推荐 DDL'}));
  expect((await screen.findByRole('alert')).textContent).toContain('已更新');
  expect(date('策划案').value).toBe('2026-11-05');expect(patch).not.toHaveBeenCalled();
 });
 it('drags using a stable scale and restores the prior date if the pointer is cancelled',async()=>{
  // jsdom does not implement PointerEvent; MouseEvent supplies the relevant coordinates.
  vi.stubGlobal('PointerEvent',MouseEvent);
  mount();await screen.findByLabelText('策划案截止日期');
  const blue=screen.getByRole('slider',{name:'策划案新DDL'}),track=blue.parentElement!;
  vi.spyOn(track,'getBoundingClientRect').mockReturnValue({left:100,width:Number(blue.getAttribute('aria-valuemax'))*10} as DOMRect);
  fireEvent.pointerDown(blue,{button:0,clientX:560});
  fireEvent.pointerMove(blue,{clientX:300});
  expect(date('策划案').value).toBe('2026-11-03');
  fireEvent.pointerCancel(blue);expect(date('策划案').value).toBe('2026-11-30');
  fireEvent.pointerDown(blue,{button:0,clientX:560});fireEvent.pointerMove(blue,{clientX:300});fireEvent.pointerUp(blue);
  fireEvent.click(screen.getByRole('button',{name:'推荐 DDL'}));
  await waitFor(()=>expect(vi.mocked(api)).toHaveBeenCalledTimes(2));
  expect(date('策划案').value).toBe('2026-11-03');
  vi.unstubAllGlobals();
 });
});
