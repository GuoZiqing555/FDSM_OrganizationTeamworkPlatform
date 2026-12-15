'use client';
import {useMemo} from 'react';
import {api,patch,post,remove} from './api';
import {useSharedWorkspace} from './shared-workspace';

const docActions:Record<string,string>={
 'GET ':'document_detail','GET context':'document_context','GET share':'document_share','GET results':'document_results',
 'GET permissions':'document_permissions','PATCH permissions':'document_update_permissions','POST sync':'document_sync','POST leave':'document_leave',
 'POST publication':'document_publish','POST results-sheet':'document_results_sheet','POST editable-copy':'document_editable_copy',
 'POST copy':'document_copy','DELETE ':'document_delete','POST export-pdf':'document_export_pdf',
};

export function useWorkspaceRequests(){
 const shared=useSharedWorkspace();
 return useMemo(()=>{
  if(!shared?.full)return {api,post,patch,remove};
  async function request<T>(method:string,path:string,body?:any):Promise<T>{
   const [route,query]=path.replace(/^\//,'').split('?'),params=new URLSearchParams(query);
   if(route==='documents'){
    const task_id=body?.task_id||params.get('task_id'),component_id=body?.component_id||params.get('component_id');
    if(method==='GET'&&!task_id)return shared!.operation<T>({kind:'document_index',body:Object.fromEntries(params)});
    return shared!.operation<T>({kind:method==='GET'?'document_list':'document_create',task_id,component_id,document_kind:body?.kind,title:body?.title});
   }
   const document=route.match(/^documents\/([a-f0-9-]{36})(?:\/([a-z-]+))?$/i);
   const action=document&&docActions[method+' '+(document[2]||'')];
   if(action&&document)return shared!.operation<T>({kind:action,document_id:document[1],body:body??Object.fromEntries(params)});
   if(route==='directory'&&method==='GET')return await shared!.people() as T;
   if(route==='file-picker'&&method==='GET')return shared!.operation<T>({kind:'files'});
   if(route==='media'&&method==='GET')return shared!.operation<T>({kind:'media'});
   if(route==='projects'&&method==='GET')return [await shared!.project()] as T;
   if(route==='tasks'&&method==='GET'){
    const project=await shared!.project(),events=new Map(project.events.map(row=>[row.id,row.canonical_name]));
    return project.tasks.map(task=>({...task,project_name:project.name,event_name:task.event_id?events.get(task.event_id):null})) as T;
   }
   const task=route.match(/^tasks\/([a-f0-9-]{36})$/i);
   if(task&&method==='GET')return shared!.task(task[1]) as Promise<T>;
   if(task&&method==='PATCH'){
    const current=await shared!.task(task[1]);
    if(body?.expected_version!==undefined&&current.version!==body.expected_version)throw new Error('任务已更新，请刷新后重试');
    return shared!.saveTask(current,body) as Promise<T>;
   }
   throw new Error('此操作需要在源组织工作台中处理');
  }
  return {api:<T=any>(path:string,options?:RequestInit)=>request<T>(options?.method||'GET',path),
   post:<T=any>(path:string,body?:unknown)=>request<T>('POST',path,body),
   patch:<T=any>(path:string,body?:unknown)=>request<T>('PATCH',path,body),
   remove:<T=any>(path:string)=>request<T>('DELETE',path)};
 },[shared]);
}
