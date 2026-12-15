import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import type {ReactNode} from 'react';
import {catalog} from '../../../api/src/task-catalog';
import {api,post,remove} from '@/lib/api';
import {assistantDisplayText} from '@/lib/assistant-display';
import {filterAssignees} from '@/lib/assignee-filter';
import {currentSemester} from '@/lib/semesters';
import {onsiteTasks} from '@/lib/event-overview';
import {projectTaskLabel} from '@/lib/workspace';
import {AssigneeControl} from './assignee-control';
import {PhoneShell} from '@/lib/phone';
import {ProjectWorkspace} from './project-workspace';
import {Overlay,TaskMenu} from './workspace-ui';

const viewer=vi.hoisted(()=>({role:'staff'}));
vi.mock('@/lib/use-actor',()=>({useActor:()=>viewer}));
vi.mock('@/lib/api',()=>({api:vi.fn(),post:vi.fn(),remove:vi.fn(),patch:vi.fn()}));
vi.mock('@/lib/features',()=>({useFeatures:()=>({ready:true,flags:{documents:true,animations:false}})}));
vi.mock('@/lib/shared-workspace',()=>({useSharedWorkspace:()=>null}));
vi.mock('@/lib/tenant-navigation',()=>({
 default:({children,...props}:React.AnchorHTMLAttributes<HTMLAnchorElement>)=><a {...props}>{children}</a>,
 useRouter:()=>({}),useSearchParams:()=>new URLSearchParams(),
}));
vi.mock('./shell',()=>({Shell:({children}:{children:ReactNode})=><main>{children}</main>,Empty:()=>null}));
vi.mock('./project-header',()=>({ProjectHeader:()=>null}));
vi.mock('./event-editor',()=>({EventEditor:()=>null}));
vi.mock('./task-dialog-redesign',()=>({TaskDialog:()=>null}));

const term=currentSemester();
const teacher={id:'teacher',display_name:'小林',username:'lin',appointments:[{...term,department:'秘书团&指导老师',position:'指导老师'}]};
beforeEach(()=>{
 vi.stubGlobal('ResizeObserver',class{observe(){}disconnect(){}});
 vi.mocked(api).mockImplementation(async path=>{
  if(path==='task-templates')return catalog;
  if(path==='projects/project')return {id:'project',name:'新骨营',events:[{id:'event',canonical_name:'开营仪式'}],tasks:[]};
  if(path==='events/event')return {tasks:[
   {id:'existing',event_id:'event',title:'已准备的海报',workspace:{template_key:'poster',state:'done'}},
   {id:'other',event_id:'other',title:'其他活动任务'},
  ]};
  if(path==='tasks/new')return {id:'new',event_id:'event',title:'上传照片',workspace:{template_key:'upload',state:'not_needed'}};
  throw Error(path);
 });
});
afterEach(()=>{cleanup();vi.unstubAllGlobals();vi.resetAllMocks();viewer.role='staff';});

it('keeps phone selections local until confirmed and discards changes on dismiss',()=>{
 const save=vi.fn();
 const second={...teacher,id:'lee',display_name:'小李',username:'lee',person_id:'profile'};
 render(<PhoneShell.Provider value={true}>
  <AssigneeControl people={[teacher,second]} value={['teacher']} onChange={save}/>
 </PhoneShell.Provider>);
 const open=()=>fireEvent.click(screen.getByRole('button',{name:/负责人，小林/}));
 const lee=()=>screen.getByRole('checkbox',{name:/关联小李/}) as HTMLInputElement;
 open();
 fireEvent.click(lee());
 expect(screen.getByRole('link',{name:'小李'}).getAttribute('href')).toBe('/people/profile');
 expect(save).not.toHaveBeenCalled();
 fireEvent.keyDown(document,{key:'Escape'});
 open();
 expect(lee().checked).toBe(false);
 fireEvent.click(screen.getByRole('button',{name:'移除小林'}));
 fireEvent.click(lee());
 fireEvent.click(screen.getByRole('button',{name:/完成/}));
 expect(save).toHaveBeenCalledTimes(1);
 expect(save).toHaveBeenCalledWith(['lee']);
});

it('isolates nested overlays, assignee portals and scroll locks',()=>{
 const close=vi.fn(),select=vi.fn(),overflow=document.body.style.overflow;
 const view=render(<Overlay title="外层" close={close}>
  <AssigneeControl people={[teacher]} value={[]} onChange={select}/>
 </Overlay>);
 fireEvent.click(screen.getByRole('button',{name:'负责人'}));
 const inner=screen.getByRole('dialog',{name:'负责人'});
 expect(inner.parentElement?.parentElement).toBe(document.body);
 fireEvent.click(screen.getByRole('checkbox',{name:/关联小林/}));
 expect(select).toHaveBeenCalledWith(['teacher']);
 fireEvent.click(inner);
 expect(close).not.toHaveBeenCalled();
 fireEvent.keyDown(document,{key:'Escape'});
 expect(close).not.toHaveBeenCalled();
 expect(document.body.style.overflow).toBe('hidden');
 fireEvent.keyDown(document,{key:'Escape'});
 expect(close).toHaveBeenCalledOnce();
 view.unmount();
 expect(document.body.style.overflow).toBe(overflow);
});

it('filters by term, position and department without losing former members',()=>{
 const people=[{id:'training',appointments:[{...term,department:'培训部',position:'干事'}]},teacher,
  {display_name:'往届',appointments:[{...term,semester_year:term.semester_year-1,department:'培训部',position:'部长'}]},
  {appointments:[{...term,department:'培训部',position:'观察员'}]}];
 expect(filterAssignees(people,true,['培训部','秘书团&指导老师'],[],'').map(p=>p.id)).toEqual(['training','teacher']);
 expect(filterAssignees(people,false,[],[],'')).toHaveLength(4);
 expect(filterAssignees(people,false,['培训部'],[],'往届')).toHaveLength(1);
 expect(filterAssignees(people,true,[],[],'',['指导老师'])).toEqual([teacher]);
 expect(filterAssignees(people,true,[],[],'',['部长'])).toEqual([]);
});

it('retains custom titles, blank categories and human-readable assistant references',()=>{
 expect(projectTaskLabel({title:'自定义通知',workspace:{template_key:'notice'}})).toBe('自定义通知');
 const blank={id:'blank',title:'自定义茶点',workspace:{template_key:'blank-3',category:'物料'}};
 expect(onsiteTasks([blank],[],'物料')).toHaveLength(1);
 expect(onsiteTasks([blank],[],'人员')).toHaveLength(0);
 const id='10000000-0000-4000-8000-000000000001';
 expect(assistantDisplayText('找到 '+id,[{target_id:id,label:'开营通知'}])).toBe('找到 开营通知');
 expect(assistantDisplayText('task_id='+id)).not.toContain(id);
});

async function openCatalog(){
 render(<TaskMenu projectId="project" eventId="event" close={vi.fn()} saved={vi.fn()}/>);
 await screen.findByText('已准备的海报');
 return screen.getByLabelText('已有任务');
}

it('scopes tasks to the event, prevents duplicate creation and keeps a failed removal visible',async()=>{
 const list=await openCatalog();
 expect(screen.queryByText('其他活动任务')).toBeNull();
 expect(list.querySelector('[data-task-state="done"] svg')).toBeTruthy();
 let finish!:(data:unknown)=>void;
 vi.mocked(post).mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
 const add=screen.getByLabelText('添加上传照片（后期）');
 fireEvent.click(add);fireEvent.click(add);
 expect(post).toHaveBeenCalledOnce();
 await act(async()=>{finish({id:'new'});});
 expect(list.querySelector('[data-task-state="not_needed"]')).toBeTruthy();
 fireEvent.click(screen.getByLabelText('移除上传照片'));
 await waitFor(()=>expect(screen.queryByLabelText('移除上传照片')).toBeNull());
 expect(remove).toHaveBeenCalledWith('task/new');
 vi.mocked(remove).mockRejectedValueOnce(Error('无法移除'));
 fireEvent.click(screen.getByLabelText('移除已准备的海报'));
 await screen.findByText('无法移除');
 expect(screen.getByLabelText('移除已准备的海报')).toBeTruthy();
});

it('keeps the compact catalog, preset icons, grouping and category search',async()=>{
 await openCatalog();
 expect(document.querySelector('h2,h5')).toBeNull();
 expect(screen.getByLabelText('关闭')).toBeTruthy();
 expect(screen.queryByText('空白任务可在任意分类下添加')).toBeNull();
 const sections=()=>Array.from(document.querySelectorAll('.catalog-template-section'),s=>s.getAttribute('aria-label'));
 expect(sections()).toEqual(['模板','基本','前期准备','物料','人员','后期']);
 const buttons=Array.from(document.querySelectorAll('.catalog-task-add'));
 for(const item of catalog){
  const label='添加'+item.name+'（'+item.category+'）';
  const button=buttons.find(b=>b.getAttribute('aria-label')===label);
  expect(!!button?.querySelector('svg'),label).toBe(!item.key.startsWith('blank-'));
  if(item.category==='人员')expect(item.components.some((c:{type:string})=>c.type==='text')).toBe(true);
 }
 for(const name of ['监考人员','领队','小红人','志愿者','受访者','饮料','零食','工作餐'])
  expect(catalog.find(t=>t.name===name)?.group,name).toBe('特殊');
 expect(catalog.find(t=>t.key==='material-3')?.name).toBe('HDMI和转接头');
 const category=(name:string)=>fireEvent.click(screen.getByRole('button',{name}));
 const groups=()=>Array.from(document.querySelectorAll('.catalog-template-group'),g=>Array.from(g.querySelectorAll('strong'),n=>n.textContent));
 category('前期准备');
 expect(groups()[0]).toEqual(expect.arrayContaining(['策划案','报名链接','通知']));
 expect(groups()[1]).toEqual(expect.arrayContaining(['对外联络','立项','保卫处审批','保险','备案','交通','住宿']));
 category('物料');
 expect(Array.from(document.querySelectorAll('h5'),h=>h.textContent)).toEqual(['常用','特殊']);
 expect(groups()[0]).toEqual(expect.arrayContaining(['翻页笔','展板']));
 expect(groups()[0]).not.toContain('无人机');
 expect(groups()[1]).toEqual(expect.arrayContaining(['无人机','抢答器']));
 category('人员');
 expect(sections()).toEqual(['人员']);
 fireEvent.change(screen.getByLabelText('搜索任务模板'),{target:{value:'无人机'}});
 expect(groups()).toEqual([['无人机飞手']]);
});

it.each(['staff','guest','leader'])('keeps timeline links navigable for %s',async role=>{
 viewer.role=role;
 render(<ProjectWorkspace id="project"/>);
 const event=await screen.findByRole('link',{name:'开营仪式'});
 expect(event.getAttribute('href')).toBe('/events/event');
 expect(event.hasAttribute('disabled')).toBe(false);
 expect(document.querySelector('.event-open-link')).toBeNull();
 const button=screen.queryByRole('button',{name:'编辑任务'});
 expect(!!button).toBe(role==='staff');
 if(button){
  fireEvent.click(button);
  await screen.findByText('已准备的海报');
  expect(api).toHaveBeenCalledWith('events/event');
 }
});
