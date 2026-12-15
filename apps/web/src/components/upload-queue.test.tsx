import React from 'react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen} from '@testing-library/react';
import {UploadQueueProvider,useUploadQueue} from './upload-queue';

class Request {
 static all:Request[]=[];
 upload:any={};onload?:()=>void;onerror?:()=>void;responseText='{}';status=201;
 send=vi.fn();abort=vi.fn();open=vi.fn();setRequestHeader=vi.fn();
 constructor(){Request.all.push(this);}
}
function Add({count=1,onDone}:{count?:number;onDone?:()=>void|Promise<void>}){
 const {enqueue}=useUploadQueue();return <button onClick={()=>{for(let i=0;i<count;i++)enqueue({file:new File(['test'],'照片'+i+'.png'),endpoint:'tasks/test/assets',onDone});}}>选择文件</button>;
}
beforeEach(()=>{Request.all=[];localStorage.setItem('org_token','test');vi.stubGlobal('XMLHttpRequest',Request);});
afterEach(()=>{cleanup();vi.unstubAllGlobals();localStorage.clear();});
it('sends once in StrictMode and continues after the task dialog unmounts',async()=>{
 const done=vi.fn();const ui=render(<React.StrictMode><UploadQueueProvider><Add onDone={done}/></UploadQueueProvider></React.StrictMode>);
 expect(screen.queryByRole('button',{name:'上传队列'})).toBeNull();
 fireEvent.click(screen.getByText('选择文件'));expect(Request.all).toHaveLength(1);expect(Request.all[0].send).toHaveBeenCalledTimes(1);
 ui.rerender(<React.StrictMode><UploadQueueProvider><span>工作台</span></UploadQueueProvider></React.StrictMode>);
 await act(async()=>Request.all[0].onload?.());expect(done).toHaveBeenCalledOnce();expect(screen.queryByRole('button',{name:'上传队列'})).toBeNull();
});
it('limits concurrent requests and starts the next queued file only after a slot is free',async()=>{
 render(<UploadQueueProvider><Add count={4}/></UploadQueueProvider>);fireEvent.click(screen.getByText('选择文件'));
 expect(Request.all).toHaveLength(2);expect(screen.getAllByText('排队中')).toHaveLength(2);
 await act(async()=>Request.all[0].onload?.());expect(Request.all).toHaveLength(3);
});
it('ignores stale callbacks after pause or cancellation and resets progress on resume',async()=>{
 const done=vi.fn();render(<UploadQueueProvider><Add onDone={done}/></UploadQueueProvider>);fireEvent.click(screen.getByText('选择文件'));
 const first=Request.all[0];act(()=>first.upload.onprogress({loaded:2,total:10,lengthComputable:true}));
 fireEvent.click(screen.getByText('暂停'));expect(first.abort).toHaveBeenCalledOnce();
 fireEvent.click(screen.getByText('继续'));expect(Request.all).toHaveLength(2);
 await act(async()=>first.onload?.());expect(done).not.toHaveBeenCalled();expect(screen.queryByText('已完成')).toBeNull();
 fireEvent.click(screen.getByText('取消'));await act(async()=>Request.all[1].onload?.());expect(done).not.toHaveBeenCalled();expect(screen.queryByRole('button',{name:'上传队列'})).toBeNull();
});
it('does not offer abort once bytes are sent and shows indexing warnings without marking uploads failed',async()=>{
 render(<UploadQueueProvider><Add onDone={()=>Promise.reject(new Error('refresh failed'))}/></UploadQueueProvider>);fireEvent.click(screen.getByText('选择文件'));
 act(()=>Request.all[0].upload.onload());expect(screen.getByText('正在保存')).toBeTruthy();expect(screen.queryByText('暂停')).toBeNull();expect(screen.queryByText('取消')).toBeNull();
 await act(async()=>Request.all[0].onload?.());expect(screen.queryByRole('button',{name:'上传队列'})).toBeNull();
 expect(screen.getByRole('alert').textContent).toContain('文件已上传，请刷新页面查看最新记录');
});
it('cancels pending uploads when switching accounts rather than submitting as the new user',()=>{
 render(<UploadQueueProvider><Add count={3}/></UploadQueueProvider>);fireEvent.click(screen.getByText('选择文件'));
 act(()=>{localStorage.setItem('org_token','another');window.dispatchEvent(new Event('storage'));});
 expect(Request.all).toHaveLength(2);expect(Request.all.every(r=>r.abort.mock.calls.length===1)).toBe(true);expect(screen.queryByRole('button',{name:'上传队列'})).toBeNull();
});
