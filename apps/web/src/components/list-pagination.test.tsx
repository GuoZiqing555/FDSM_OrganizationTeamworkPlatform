import {afterEach,it,expect,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen} from '@testing-library/react';
import {Pagination,useLocalPagination} from './pagination';
import {SemesterRoster} from './semester-roster';
import {api,post} from '@/lib/api';
vi.mock('@/lib/api',()=>({api:vi.fn(),post:vi.fn()}));
afterEach(()=>{cleanup();vi.clearAllMocks();});
function List({rows,filter}:{rows:string[];filter:string}){const p=useLocalPagination(rows,filter,2);return <><div>{p.items.join(',')}</div><Pagination page={p.page} onChange={p.setPage} total={p.total} pageSize={2}/></>;}
it('resets the page when filtering and clamps it after the last row is deleted',()=>{
 const {rerender}=render(<List rows={['a','b','c']} filter="all"/>);fireEvent.click(screen.getByRole('button',{name:'下一页'}));expect(screen.getByText('c')).toBeTruthy();
 rerender(<List rows={['a','b']} filter="all"/>);expect(screen.getByText('a,b')).toBeTruthy();expect(screen.getByText('第 1 / 1 页')).toBeTruthy();
 rerender(<List rows={['a','b','c','d']} filter="new"/>);expect(screen.getByText('a,b')).toBeTruthy();expect((screen.getByRole('button',{name:'上一页'}) as HTMLButtonElement).disabled).toBe(true);
});
it('jumps to an entered page, clamps it to the last page and cancels on Escape',()=>{
 render(<List rows={['a','b','c','d','e','f']} filter="all"/>);
 fireEvent.click(screen.getByRole('button',{name:'第 1 / 3 页'}));
 const input=screen.getByRole<HTMLInputElement>('textbox',{name:'跳转页码'});
 fireEvent.change(input,{target:{value:'8'}});
 fireEvent.keyDown(input,{key:'Enter'});
 expect(screen.getByText('e,f')).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:'第 3 / 3 页'}));
 const editing=screen.getByRole<HTMLInputElement>('textbox',{name:'跳转页码'});
 fireEvent.change(editing,{target:{value:'1'}});
 fireEvent.keyDown(editing,{key:'Escape'});
 expect(screen.getByText('e,f')).toBeTruthy();
});
it('shows the entire roster and preview together and submits entries from every department',async()=>{
 vi.mocked(api).mockResolvedValue({departments:Array.from({length:4},(_,i)=>({id:'department'+i,name:'部门'+i,positions:['部长','干事']})),entries:[],revision:'revision'});
 vi.mocked(post).mockResolvedValue({items:Array.from({length:26},(_,i)=>({key:String(i),name:'待核对'+i,candidates:[]})),removed:[],ready:true});
 render(<SemesterRoster/>);await screen.findByLabelText('部门0部长新增人员');
 fireEvent.change(screen.getByLabelText('部门0部长新增人员'),{target:{value:'张同学'}});
 expect(screen.queryByRole('button',{name:'下一页'})).toBeNull();
 fireEvent.change(screen.getByLabelText('部门3干事新增人员'),{target:{value:'李同学'}});
 await act(async()=>{fireEvent.click(screen.getByRole('button',{name:'预览账号匹配与任职变更'}));});
 expect(post).toHaveBeenCalledWith('admin/semester-roster/preview',expect.objectContaining({entries:expect.arrayContaining([expect.objectContaining({name:'张同学'}),expect.objectContaining({name:'李同学'})])}));
 expect(screen.getByText('待核对25')).toBeTruthy();
 expect(screen.queryByRole('button',{name:'下一页'})).toBeNull();
});
