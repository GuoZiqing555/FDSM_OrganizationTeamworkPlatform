import React from 'react';
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {TaskDialog} from './task-dialog-redesign';
const state=vi.hoisted(()=>({task:null as any,ready:true,simple:false,fail:false,enqueue:vi.fn(),patch:vi.fn()}));
vi.mock('@/lib/organization-runtime',()=>({useOrganizationRuntime:()=>({
 ready:state.ready,error:'',refresh:async()=>{},
 snapshot:state.ready?{features:{task_card_mode:state.simple?'simple':'full',workspace_mode:'two_level'}}:undefined,
})}));
vi.mock('@/lib/api',()=>({api:vi.fn(async(path:string)=>{if(path.startsWith('tasks/')){if(state.fail)throw Error('任务不存在');return structuredClone(state.task);}return [];}),patch:state.patch,post:vi.fn(),remove:vi.fn()}));
vi.mock('./upload-queue',()=>({useUploadQueue:()=>({enqueue:state.enqueue})}));
vi.mock('./workspace-ui',()=>({Overlay:({children,header,close}:any)=><div>{header}{children}<button onClick={close}>退出任务</button></div>}));
vi.mock('./task-review',()=>({TaskReview:()=>null}));
vi.mock('./task-documents',()=>({TaskDocuments:()=>null}));
vi.mock('./parse-document-button',()=>({ParseDocumentButton:()=>null}));
vi.mock('./assignee-picker',()=>({AssigneePanel:()=>null}));
vi.mock('./selection',()=>({FilePicker:()=>null,downloadFile:vi.fn()}));
beforeEach(()=>{state.ready=true;state.simple=false;state.fail=false;state.enqueue.mockReset();state.patch.mockReset();state.task={id:'task',title:'资料整理',version:1,can_edit:true,workspace:{state:'todo',components:[{id:'text',type:'text',label:'说明',state:'todo',text:'已有文字',asset_ids:[],assignee_ids:[]},{id:'upload',type:'upload',label:'附件',state:'todo',text:'',asset_ids:[],assignee_ids:[]}]},uploads:[],references:[]};});
afterEach(()=>{cleanup();vi.restoreAllMocks();});
it('preserves unsaved typing when a background upload refreshes the task',async()=>{
 const ui=render(<TaskDialog id="task" close={()=>{}}/>);
 await screen.findByDisplayValue('已有文字');
 await act(async()=>fireEvent.change(ui.container.querySelector('input[type=file]')!,{target:{files:[new File(['data'],'附件.txt')]}}));
 expect(state.enqueue).toHaveBeenCalledOnce();
 fireEvent.change(screen.getByDisplayValue('已有文字'),{target:{value:'正在编辑但还未保存'}});
 state.task.version=2;state.task.workspace.components[0].text='服务器旧文字';
 await act(async()=>state.enqueue.mock.calls[0][0].onDone());
 expect(screen.getByDisplayValue('正在编辑但还未保存')).toBeTruthy();expect(screen.queryByDisplayValue('服务器旧文字')).toBeNull();
});
it('shows a failed load and retry instead of an endless loading message',async()=>{
 state.fail=true;render(<TaskDialog id="task" close={()=>{}}/>);await screen.findByText('任务不存在');
 state.fail=false;fireEvent.click(screen.getByText('重新加载'));await screen.findByDisplayValue('已有文字');
});
it('keeps a conflicting draft available for retry or download',async()=>{
 state.patch.mockRejectedValue(new Error('版本已变化，请刷新'));
 render(<TaskDialog id="task" close={()=>{}}/>);await screen.findByDisplayValue('已有文字');
 fireEvent.change(screen.getByDisplayValue('已有文字'),{target:{value:'不能丢掉的草稿'}});
 fireEvent.click(screen.getByText('退出任务'));
 await waitFor(()=>expect(screen.getByRole('alert').textContent).toContain('版本已变化'));
 expect(screen.getByDisplayValue('不能丢掉的草稿')).toBeTruthy();expect(screen.getByText('下载草稿')).toBeTruthy();
});
it('edits components from the bottom, adds by type and restores a removed component',async()=>{
 state.patch.mockImplementation(async(_path:string,payload:any)=>{state.task={...state.task,...structuredClone(payload),version:state.task.version+1};});
 const ui=render(<TaskDialog id="task" close={()=>{}}/>);await screen.findByDisplayValue('已有文字');
 const edit=screen.getByRole('button',{name:'编辑'});expect(edit.closest('footer')).toBeTruthy();
 expect(screen.queryByRole('button',{name:'删除子任务：说明'})).toBeNull();
 fireEvent.click(edit);fireEvent.click(screen.getByRole('button',{name:'删除子任务：说明'}));expect(screen.queryByDisplayValue('已有文字')).toBeNull();
 fireEvent.click(screen.getByText('补充说明与已移除子任务'));fireEvent.click(screen.getByRole('button',{name:'恢复 说明'}));expect(screen.getByDisplayValue('已有文字')).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:'添加'}));const options=screen.getByRole('group',{name:'子任务类型'});expect(options).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:'待办事项'}));expect(screen.getByDisplayValue('待办事项')).toBeTruthy();expect(screen.queryByRole('group',{name:'子任务类型'})).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'完成编辑'}));await screen.findByRole('button',{name:'编辑'});
 expect(state.task.workspace.components.map((c:any)=>c.type)).toEqual(['upload','text','check']);expect(ui.container.querySelector('.task-remove-component')).toBeNull();
});
it('does not offer component editing for a read-only task',async()=>{
 state.task.can_edit=false;render(<TaskDialog id="task" close={()=>{}}/>);await screen.findByDisplayValue('已有文字');expect(screen.queryByRole('button',{name:'编辑'})).toBeNull();expect(screen.queryByRole('button',{name:'添加'})).toBeNull();
});

it('waits for the organization mode and shows just the editable venue even on a legacy card',async()=>{
 state.ready=false;state.simple=true;
 state.task.event={id:'event',version:7,location_spec:{value:'旧址',certainty:'tentative'}};
 state.task.workspace.template_key='venue';
 state.task.workspace.components.push({id:'old',type:'message_board',label:'留言板',state:'todo',text:''});
 const close=vi.fn();
 const ui=render(<TaskDialog id="task" close={close}/>);
 await screen.findByText('正在加载任务…');
 expect(screen.queryByDisplayValue('已有文字')).toBeNull();
 state.ready=true;
 ui.rerender(<TaskDialog id="task" close={close}/>);
 const venue=await screen.findByRole('textbox',{name:'活动地点'});
 expect((venue as HTMLInputElement).value).toBe('旧址');
 expect(ui.container.querySelectorAll('textarea')).toHaveLength(0);
 expect(screen.queryByText('留言板')).toBeNull();
 fireEvent.change(venue,{target:{value:'实验楼 102'}});
 fireEvent.click(screen.getByText('退出任务'));
 await waitFor(()=>expect(close).toHaveBeenCalledOnce());
 expect(state.patch.mock.calls[0][1]).toMatchObject({event_location_spec:{value:'实验楼 102',certainty:'tentative'},event_expected_version:7});
});

it.each(['date','time'])('protects the built-in %s while allowing added fields to be removed',async type=>{
 state.task.workspace.template_key=type;
 state.task.workspace.components.unshift({...state.task.workspace.components[0],type,id:'builtin',label:'活动字段'});
 render(<TaskDialog id="task" close={()=>{}}/>);
 fireEvent.click(await screen.findByRole('button',{name:'编辑'}));
 expect(screen.queryByRole('button',{name:'删除子任务：活动字段'})).toBeNull();
 expect(screen.getByRole('button',{name:'删除子任务：附件'})).toBeTruthy();
});
