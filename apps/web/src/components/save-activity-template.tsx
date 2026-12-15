'use client';

import {useEffect,useState,type FormEvent} from 'react';
import {api,post} from '@/lib/api';
import type {OrganizationTemplateSummary} from '@/lib/organization-templates';
import {Overlay} from './workspace-ui';

export function SaveActivityTemplate({activity,project,close}:{activity:any;project:any;close:()=>void}){
 const [rows,setRows]=useState<OrganizationTemplateSummary[]>();
 const [mode,setMode]=useState<'add'|'update'>('add'),[target,setTarget]=useState('');
 const [name,setName]=useState(activity.canonical_name||''),[projectName,setProjectName]=useState(project.name);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[saved,setSaved]=useState('');
 useEffect(()=>{
  const controller=new AbortController();
  void api<OrganizationTemplateSummary[]>('organization/templates',{signal:controller.signal}).then(list=>{
    setRows(list);
    if(list.some(row=>row.id===(activity.organization_template_source_id??project.organization_template_id)&&row.events.some(item=>item.id===activity.organization_template_event_id)))setMode('update');
   })
   .catch(problem=>{if(!controller.signal.aborted)setError(problem.message);});
  return()=>controller.abort();
 },[]);
 const sourceId=activity.organization_template_source_id??project.organization_template_id;
 const source=rows?.find(row=>row.id===sourceId&&row.events.some(event=>event.id===activity.organization_template_event_id));
 const chosen=mode==='update'?source:rows?.find(row=>row.id===target);
 async function save(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  if(busy)return;
  setBusy(true);setError('');
  try{
   const result=await post<{project:OrganizationTemplateSummary}>(`events/${activity.id}/template`,{
    action:mode,event_version:activity.version,event_name:name,project_template_id:chosen?.id,
    new_project_name:chosen?undefined:projectName,expected_template_version:chosen?.version,
   });
   setSaved(result.project.name);
  }catch(problem){setError((problem as Error).message);}finally{setBusy(false);}
 }
 return <Overlay title={source?'更新模板':'存为模板'} close={()=>{if(!busy)close();}}>
  {saved?<div className="form-stack"><p role="status">已保存到「{saved}」。</p><div><button className="btn btn-primary" onClick={close}>完成</button></div></div>:
   <form className="form-stack" onSubmit={save}>
    {source&&<label>保存方式<select value={mode} onChange={event=>setMode(event.target.value==='update'?'update':'add')}>
     <option value="add">另存为模板活动</option><option value="update">更新来源模板 · {source.name}</option></select></label>}
    {mode==='add'&&<label>存入项目模板<select value={target} onChange={event=>setTarget(event.target.value)}>
     <option value="">新建项目模板</option>{rows?.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}</select></label>}
    {mode==='add'&&!target&&<label>项目模板名称<input value={projectName} onChange={event=>setProjectName(event.target.value)} required maxLength={120}/></label>}
    <label>模板活动名称<input value={name} onChange={event=>setName(event.target.value)} required maxLength={120}/></label>
    <small className="muted">保存活动流程、任务和组件结构。负责人、日期、填写内容与上传记录会留在原活动。</small>
    {error&&<p role="alert" className="error-box">{error}</p>}
    <div><button className="btn btn-primary" disabled={busy||!rows}>{busy?'正在保存…':mode==='update'?'更新模板':'保存模板'}</button></div>
   </form>}
 </Overlay>;
}
