import {afterEach,beforeEach,it,expect,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import AdminPage from '@/app/admin/page';
import {AdminPeople} from './admin-people';
import {AdminRecords} from './admin-records';
import {api,post} from '@/lib/api';
const settings=vi.hoisted(()=>({managed:false,projectTemplates:false}));
vi.mock('@/components/shell',()=>({Shell:({children}:any)=><main>{children}</main>,Empty:({title}:any)=><p>{title}</p>,roleLabel:(s:string)=>s}));
vi.mock('@/lib/api',()=>({api:vi.fn(),post:vi.fn(),patch:vi.fn(),remove:vi.fn()}));
vi.mock('@/lib/use-actor',()=>({useActor:()=>({role:'admin'})}));
vi.mock('@/lib/organization-brand',()=>({useOrganizationBrand:()=>({managed:settings.managed})}));
vi.mock('@/lib/features',()=>({useFeatures:()=>({flags:{project_templates:settings.projectTemplates},ready:true})}));
vi.mock('@/lib/use-departments',()=>({useDepartments:()=>['培训部'],useDepartmentOptions:()=>[{id:'training',name:'培训部',positions:['干事','部长']}]}));
vi.mock('@/components/directory-view',()=>({PEOPLE_TAGS:[]}));
const people=Array.from({length:26},(_,i)=>({id:String(i),display_name:`成员${i}`,username:`user${i}`,identity:'干事'}));
beforeEach(()=>{vi.clearAllMocks();settings.managed=false;settings.projectTemplates=false;});afterEach(cleanup);
it('loads no management lists on the landing page and links every module to its own route',()=>{
 render(<AdminPage/>);
 expect(screen.getAllByRole('link')).toHaveLength(10);
 expect(screen.getByRole('link',{name:/组织外观/}).getAttribute('href')).toBe('/admin/appearance');
 expect(screen.getByRole('link',{name:/账号与人员/}).getAttribute('href')).toBe('/admin/people');
 expect(screen.queryByRole('link',{name:/功能开关|AI 助手设置/})).toBeNull();
 expect(screen.getByRole('link',{name:/文件与存储/}).getAttribute('href')).toBe('/admin/storage');
 expect(screen.getByRole('link',{name:/待办与提醒/}).getAttribute('href')).toBe('/admin/reminders');
 expect(api).not.toHaveBeenCalled();
 expect(document.querySelector('details')).toBeNull();
});
it('opens the managed organization settings when project templates are enabled',()=>{
 settings.managed=true;
 settings.projectTemplates=true;
 render(<AdminPage/>);
 expect(screen.getByRole('link',{name:/模板管理/}).getAttribute('href')).toBe('/admin/templates');
 expect(screen.getByRole('link',{name:/功能权限管理/}).getAttribute('href')).toBe('/admin/permissions');
 expect(screen.queryByRole('link',{name:/工作日设置|操作记录/})).toBeNull();
});
it('replaces people pages rather than appending them and keeps an edit from being discarded by paging',async()=>{
 vi.mocked(api).mockImplementation(async path=>path.includes('offset=0')?people:[{...people[0],id:'next',display_name:'下一页成员'}]);
 render(<AdminPeople/>);await screen.findByText('成员0');expect(screen.queryByText('成员25')).toBeNull();fireEvent.click(screen.getByRole('button',{name:'下一页'}));await screen.findByText('下一页成员');expect(screen.queryByText('成员0')).toBeNull();expect(api).toHaveBeenCalledWith('people?limit=26&offset=25');
 fireEvent.click(screen.getByRole('button',{name:'编辑'}));expect((screen.getByRole('button',{name:'上一页'}) as HTMLButtonElement).disabled).toBe(true);
});
it('returns to the previous page after restoring its last item and prevents duplicate restores',async()=>{
 let restored=false,finish!:(v:any)=>void;
 vi.mocked(api).mockImplementation(async path=>path.includes('offset=0')?people.map(p=>({...p,type:'task',label:p.display_name,deleted_at:'2026-10-15T00:00:00Z'})):restored?[]:[{id:'last',type:'task',label:'最后一项',deleted_at:'2026-10-15T00:00:00Z'}]);
 vi.mocked(post).mockImplementation(()=>new Promise(r=>{finish=r;}));
 render(<AdminRecords kind="recycle-bin"/>);await screen.findByText('成员0');fireEvent.click(screen.getByRole('button',{name:'下一页'}));await screen.findByText('最后一项');const restore=screen.getByRole('button',{name:'恢复'});fireEvent.click(restore);fireEvent.click(restore);expect(post).toHaveBeenCalledTimes(1);
 await act(async()=>{restored=true;finish({});});await waitFor(()=>expect(screen.getByText('成员0')).toBeTruthy());expect(screen.getByText('第 1 页')).toBeTruthy();
});
