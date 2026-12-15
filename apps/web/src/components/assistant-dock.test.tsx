import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {api,post} from '@/lib/api';
import {AssistantDock} from './assistant-dock';

vi.mock('@/lib/api',()=>({api:vi.fn(),post:vi.fn()}));
vi.mock('next/navigation',()=>({usePathname:()=>'/ai'}));
vi.mock('next/link',()=>({default:({children,...props}:any)=><a {...props}>{children}</a>}));
vi.mock('./page-address',()=>({PageAddress:()=>null}));
vi.mock('./task-dialog-redesign',()=>({TaskDialog:()=>null}));
vi.mock('./proposal-review',()=>({ProposalReview:()=>null}));
let run:any;
const stopped=()=>({...run,status:'cancelled',phase:'cancelled',progress:[...run.progress,{message:'本轮不再继续处理。',activity:'cancelled',at:new Date().toISOString()}]});
beforeEach(()=>{
 vi.resetAllMocks();sessionStorage.clear();
 vi.stubGlobal('ResizeObserver',class {observe(){}disconnect(){}});
 run={id:'run-1',conversation_id:'session',status:'running',input:{text:'跟进活动安排'},progress:[{message:'正在核对已有任务',at:new Date().toISOString()}],created_at:new Date().toISOString()};
 vi.mocked(api).mockImplementation(async(path:string)=>path==='ai/session'?{conversation_id:'session'}:path==='ai/runs'?[run]:stopped());
});
afterEach(()=>{cleanup();vi.unstubAllGlobals();});

it('replaces send with stop, preserves typed text and ignores stale running polls',async()=>{
 let finish!:(value:any)=>void;
 vi.mocked(api).mockImplementation(async(path:string)=>path==='ai/session'?{conversation_id:'session'}:path==='ai/runs'?[run]:new Promise(resolve=>{finish=resolve;}));
 render(<AssistantDock expanded/>);
 const stop=await screen.findByRole('button',{name:'停止处理'});
 expect(screen.queryByRole('button',{name:'发送消息'})).toBeNull();
 const input=screen.getByRole('textbox',{name:'AI 指令或文件说明'});
 fireEvent.change(input,{target:{value:'改为查看下周活动'}});
 fireEvent.submit(input.closest('form')!);
 expect(post).not.toHaveBeenCalled();
 fireEvent.click(stop);fireEvent.click(stop);
 expect((screen.getByRole('button',{name:'正在停止处理'}) as HTMLButtonElement).disabled).toBe(true);
 expect(vi.mocked(api).mock.calls.filter(([path])=>path.endsWith('/cancel'))).toHaveLength(1);
 await act(async()=>finish(stopped()));
 await screen.findByRole('button',{name:'发送消息'});
 expect(screen.getByText('本轮不再继续处理。')).toBeTruthy();
 expect((input as HTMLTextAreaElement).value).toBe('改为查看下周活动');
 await waitFor(()=>expect(screen.queryByRole('button',{name:'停止处理'})).toBeNull());
});

it('keeps stop available when cancellation could not be confirmed',async()=>{
 vi.mocked(api).mockImplementation(async(path:string)=>{
  if(path==='ai/session')return {conversation_id:'session'};
  if(path==='ai/runs')return [run];
  throw Error('network');
 });
 render(<AssistantDock expanded/>);
 fireEvent.click(await screen.findByRole('button',{name:'停止处理'}));
 await screen.findByText('未能确认所有请求已停止，请检查网络后重试。');
 expect((screen.getByRole('button',{name:'停止处理'}) as HTMLButtonElement).disabled).toBe(false);
 expect(screen.queryByText('已停止')).toBeNull();
});

it('preserves a result that completed just before the stop request',async()=>{
 vi.mocked(api).mockImplementation(async(path:string)=>path==='ai/session'?{conversation_id:'session'}:path==='ai/runs'?[run]:{...run,status:'completed',progress:[{message:'已整理完毕',at:new Date().toISOString()}]});
 render(<AssistantDock expanded/>);
 fireEvent.click(await screen.findByRole('button',{name:'停止处理'}));
 await screen.findByText('已整理完毕');
 expect(screen.queryByText('已停止')).toBeNull();
 await screen.findByRole('button',{name:'发送消息'});
});
