import {afterEach,beforeEach,it,expect,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {EventEditor} from './event-editor';
import {api,patch,post,remove} from '@/lib/api';
vi.mock('@/lib/api',()=>({api:vi.fn(),patch:vi.fn(),post:vi.fn(),remove:vi.fn()}));
vi.mock('./workspace-ui',()=>({Overlay:({children}:any)=><div role="dialog">{children}</div>,TimeFields:()=>null,TaskCatalog:()=>null}));
const rows=[{id:'a',canonical_name:'准备',version:1,event_type:'milestone',time_spec:{}},{id:'b',canonical_name:'开营',version:1,event_type:'offline_activity',time_spec:{date:{value:'2026-11-01'}}},{id:'c',canonical_name:'收尾',version:1,event_type:'offline_activity',time_spec:{date:{value:'2026-11-02'}}}];
const saved=vi.fn();
beforeEach(()=>{vi.clearAllMocks();vi.mocked(api).mockResolvedValue({events:rows});vi.mocked(patch).mockResolvedValue({});vi.spyOn(window,'confirm').mockReturnValue(true);});
afterEach(()=>{cleanup();vi.restoreAllMocks();});
const node=(name:string)=>screen.getByText(name.split(' ')[0],{selector:'strong'}).closest('[draggable]')!;
async function mount(){render(<EventEditor projectId="project" close={()=>{}} saved={saved}/>);await screen.findByText('正在编辑「准备」');}
function drag(from:Element,to:Element){fireEvent.dragStart(from,{dataTransfer:{effectAllowed:'',setData:vi.fn()}});fireEvent.dragOver(to);fireEvent.drop(to);}
it('reorders by drag and saves the expected order, without move buttons',async()=>{
 await mount();expect(screen.queryByRole('button',{name:/上移|下移/})).toBeNull();
 drag(node('准备'),node('开营 2026-11-01'));
 await waitFor(()=>expect(patch).toHaveBeenCalledWith('projects/project/events/order',{expected_order:['a','b','c'],event_ids:['b','a','c']}));
 await waitFor(()=>expect(saved).toHaveBeenCalledTimes(1));
});
it('keeps the existing order if the date conflict is declined',async()=>{
 await mount();vi.mocked(window.confirm).mockReturnValue(false);
 drag(node('收尾 2026-11-02'),node('开营 2026-11-01'));
 expect(window.confirm).toHaveBeenCalled();expect(patch).not.toHaveBeenCalled();
});
it('does not save a cancelled drag and displays server conflicts',async()=>{
 await mount();const source=node('准备');fireEvent.dragStart(source,{dataTransfer:{setData:vi.fn()}});fireEvent.dragEnd(source);fireEvent.drop(node('开营 2026-11-01'));expect(patch).not.toHaveBeenCalled();
 vi.mocked(patch).mockRejectedValueOnce(new Error('顺序已被其他人修改'));
 drag(source,node('开营 2026-11-01'));expect(await screen.findByRole('alert')).toHaveProperty('textContent','顺序已被其他人修改');expect(saved).not.toHaveBeenCalled();
});
it('autosaves edited fields and uses the returned version for changes made during the write',async()=>{
 await mount();
 expect(screen.queryByRole('button',{name:'保存节点'})).toBeNull();
 let finish!:(value:{version:number})=>void;
 vi.mocked(patch).mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;})).mockResolvedValue({version:3});
 const input=screen.getByRole('textbox',{name:'名称'});
 fireEvent.change(input,{target:{value:'前期准备'}});
 await waitFor(()=>expect(patch).toHaveBeenCalledWith('events/a',expect.objectContaining({canonical_name:'前期准备',expected_version:1})));
 fireEvent.change(input,{target:{value:'前期筹备'}});
 finish({version:2});
 await waitFor(()=>expect(patch).toHaveBeenLastCalledWith('events/a',expect.objectContaining({canonical_name:'前期筹备',expected_version:2})));
 await screen.findByText('正在编辑「前期筹备」');
 expect((input as HTMLInputElement).value).toBe('前期筹备');
});

it('keeps tentative controls with the corresponding fields and preserves drafts on a cancelled switch',async()=>{
 await mount();
 fireEvent.click(screen.getAllByRole('button',{name:'添加'})[0]);
 await screen.findByText('添加到「准备」之前');
 const name=screen.getByRole('textbox',{name:'名称'});
 const location=screen.getByRole('textbox',{name:'地点'});
 for(const [input,title] of [[name,'名称'],[location,'地点']] as const){
  const check=screen.getByRole('checkbox',{name:title+'暂定'});
  expect(check.closest('.event-field')?.contains(input)).toBe(true);
  fireEvent.click(check);
 }
 fireEvent.change(name,{target:{value:'筹备会'}});
 fireEvent.change(location,{target:{value:'报告厅'}});
 vi.mocked(window.confirm).mockReturnValueOnce(false);
 fireEvent.click(screen.getByText('准备',{selector:'strong'}));
 expect((name as HTMLInputElement).value).toBe('筹备会');
 const created={...rows[1],id:'new',canonical_name:'筹备会'};
 vi.mocked(post).mockImplementationOnce(async()=>{
  vi.mocked(api).mockResolvedValue({events:[created,...rows]});
  return {id:'new'};
 });
 fireEvent.click(screen.getByRole('button',{name:'添加节点'}));
 await screen.findByText('正在编辑「筹备会」');
 expect(post).toHaveBeenCalledWith('projects/project/events',expect.objectContaining({
  canonical_name:'筹备会',name_tentative:true,insert_before_event_id:'a',location_spec:{value:'报告厅',certainty:'tentative'},
 }));
 vi.mocked(api).mockResolvedValue({events:rows});
 fireEvent.click(screen.getByRole('button',{name:'移到回收站'}));
 await screen.findByText('正在编辑「准备」');
 expect(remove).toHaveBeenCalledWith('event/new');
 expect(saved).toHaveBeenCalledTimes(2);
});
