import {act,cleanup,fireEvent,render,screen} from '@testing-library/react';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {EventAgenda} from './event-tables';
import {patch} from '@/lib/api';

vi.mock('@/lib/api',()=>({patch:vi.fn()}));
vi.mock('./assignee-control',()=>({AssigneeControl:()=>null}));
const request=vi.mocked(patch);
const event={id:'event-1',version:3,agenda:[{id:'row-1',title:'签到',notes:'',start_time_of_day:'09:00'}]};
const saved=vi.fn().mockResolvedValue(undefined);
const settle=async()=>{await act(async()=>{await Promise.resolve();});};
const tick=async(ms=700)=>{await act(async()=>{await vi.advanceTimersByTimeAsync(ms);});};
beforeEach(()=>{
 vi.useFakeTimers();vi.clearAllMocks();
 request.mockImplementation(async(_path,body:any)=>({version:body.expected_version+1,items:body.items.map((row:any,index:number)=>({...row,id:row.id||`new-${index}`}))}));
});
afterEach(()=>{cleanup();vi.useRealTimers();vi.unstubAllGlobals();});

describe('activity agenda autosave',()=>{
 it('reorders on long-press release, and cancels without writing',async()=>{
  vi.stubGlobal('PointerEvent',MouseEvent);
  render(<EventAgenda event={{...event,agenda:[...event.agenda,{id:'row-2',title:'致辞'}]}} editable saved={saved}/>);
  const handle=screen.getByRole('button',{name:'拖动环节：签到'}),target=screen.getByDisplayValue('致辞').closest('tr')!;
  Object.defineProperty(document,'elementFromPoint',{configurable:true,value:vi.fn(()=>target)});
  expect(screen.queryByRole('button',{name:'上移'})).toBeNull();
  fireEvent.pointerDown(handle,{button:0,pointerId:1});await tick(190);fireEvent.pointerMove(handle,{clientX:10,clientY:100});fireEvent.pointerCancel(handle);await settle();expect(request).not.toHaveBeenCalled();
  fireEvent.pointerDown(handle,{button:0,pointerId:1});await tick(190);fireEvent.pointerMove(handle,{clientX:10,clientY:100});expect(request).not.toHaveBeenCalled();fireEvent.pointerUp(handle);await settle();
  expect(request.mock.calls.at(-1)?.[1]).toMatchObject({items:[{id:'row-2'},{id:'row-1'}]});
 });
 it('adds, edits, reorders and removes without a save button, using returned versions and IDs',async()=>{
  render(<EventAgenda event={event} editable saved={saved}/>);
  expect(screen.queryByRole('button',{name:'保存流程'})).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:/添加环节/}));await settle();
  expect(request).toHaveBeenCalledWith('events/event-1/agenda',expect.objectContaining({expected_version:3,items:expect.arrayContaining([expect.objectContaining({title:'新环节'})])}));
  fireEvent.change(screen.getAllByLabelText('环节名称')[1],{target:{value:'开场'}});await tick();
  expect(request.mock.calls.at(-1)?.[1]).toMatchObject({expected_version:4,items:[{id:'row-1'},{id:'new-1',title:'开场'}]});
  fireEvent.keyDown(screen.getByRole('button',{name:'拖动环节：开场'}),{key:'ArrowUp'});await settle();
  expect(request.mock.calls.at(-1)?.[1]).toMatchObject({expected_version:5,items:[{id:'new-1'},{id:'row-1'}]});
  fireEvent.click(screen.getByRole('button',{name:'删除环节：开场'}));await settle();
  expect(request.mock.calls.at(-1)?.[1]).toMatchObject({expected_version:6,items:[{id:'row-1'}]});
 });
 it('keeps typing and focus while an earlier addition is saving, and does not duplicate the new row',async()=>{
  let resolve!:(value:any)=>void;
  request.mockImplementationOnce(()=>new Promise(r=>{resolve=r;}));
  render(<EventAgenda event={event} editable saved={saved}/>);
  fireEvent.click(screen.getByRole('button',{name:/添加环节/}));
  const input=screen.getAllByLabelText('环节名称')[1] as HTMLInputElement;
  input.focus();fireEvent.change(input,{target:{value:'领导致辞'}});
  expect(input.disabled).toBe(false);
  const first=request.mock.calls[0][1] as any;
  await act(async()=>{resolve({version:4,items:first.items.map((row:any,i:number)=>({...row,id:row.id||`new-${i}`}))});});
  expect(document.activeElement).toBe(input);
  expect(input.value).toBe('领导致辞');
  expect(request).toHaveBeenCalledTimes(2);
  expect(request.mock.calls[1][1]).toMatchObject({expected_version:4,items:[{id:'row-1'},{id:'new-1',title:'领导致辞'}]});
  await tick();expect(request).toHaveBeenCalledTimes(2);
 });
 it('waits until Chinese composition finishes',async()=>{
  render(<EventAgenda event={event} editable saved={saved}/>);
  const input=screen.getByLabelText('环节名称');
  fireEvent.compositionStart(input);fireEvent.change(input,{target:{value:'qian'}});await tick();
  expect(request).not.toHaveBeenCalled();
  fireEvent.change(input,{target:{value:'签到入场'}});fireEvent.compositionEnd(input);await tick();
  expect(request).toHaveBeenCalledTimes(1);
  expect(request.mock.calls[0][1]).toMatchObject({items:[{title:'签到入场'}]});
 });
 it('keeps a newly added row focused when the parent reloads the saved agenda',async()=>{
  const {rerender}=render(<EventAgenda event={event} editable saved={saved}/>);
  fireEvent.click(screen.getByRole('button',{name:/添加环节/}));await settle();
  const input=screen.getAllByLabelText('环节名称')[1];input.focus();
  rerender(<EventAgenda event={{...event,version:4,agenda:[...event.agenda,{id:'new-1',title:'新环节',notes:'',start_time_of_day:''}]}} editable saved={saved}/>);
  expect(document.activeElement).toBe(input);expect(screen.getAllByLabelText('环节名称')[1]).toBe(input);
 });
 it('retains failed edits for retry and ignores a parent refresh until they are saved',async()=>{
  request.mockRejectedValueOnce(new Error('网络中断'));
  const {rerender}=render(<EventAgenda event={event} editable saved={saved}/>);
  fireEvent.change(screen.getByLabelText('环节名称'),{target:{value:'签到与暖场'}});await tick();
  expect(screen.getByRole('alert').textContent).toContain('输入已保留');
  rerender(<EventAgenda event={{...event}} editable saved={saved}/>);
  expect((screen.getByLabelText('环节名称') as HTMLInputElement).value).toBe('签到与暖场');
  fireEvent.click(screen.getByRole('button',{name:'重试'}));await settle();
  expect(request).toHaveBeenCalledTimes(2);expect(screen.queryByRole('alert')).toBeNull();
 });
 it('does not resave when focus leaves after a successful autosave or when refresh fails',async()=>{
  const failRefresh=vi.fn().mockRejectedValue(new Error('刷新失败'));
  render(<EventAgenda event={event} editable saved={failRefresh}/>);
  fireEvent.change(screen.getByLabelText('环节名称'),{target:{value:'开场签到'}});await tick();
  fireEvent.blur(screen.getByLabelText('环节名称'),{relatedTarget:null});await settle();
  expect(request).toHaveBeenCalledTimes(1);expect(screen.queryByRole('alert')).toBeNull();
 });
 it('flushes pending edits when leaving and never writes read-only agendas',async()=>{
  const {unmount}=render(<EventAgenda event={event} editable saved={saved}/>);
  fireEvent.change(screen.getByLabelText('环节说明'),{target:{value:'请提前到场'}});unmount();await settle();
  expect(request).toHaveBeenCalledTimes(1);
  render(<EventAgenda event={event} editable={false} saved={saved}/>);
  expect(screen.queryByRole('button',{name:/添加环节/})).toBeNull();
  expect((screen.getByLabelText('环节名称') as HTMLInputElement).disabled).toBe(true);
 });
});
