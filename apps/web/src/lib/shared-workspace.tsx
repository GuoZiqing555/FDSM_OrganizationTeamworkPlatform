'use client';
import {browserId} from '@/lib/browser-id';


import {createContext,useContext} from 'react';
import {shareRequest,sharedWorkspaceHref,type ShareGrant,type SharedProject,type SharedTask} from './organization-sharing';
import {taskState} from './workspace';
import {api} from './api';

const noScope=()=>new Error('此内容不在共享范围内');
type Edit={kind:'project'|'event'|'task'|'text'|'agenda'|'order'|'deadlines';id:string;version:number;fields?:Record<string,string>;update?:unknown};
const different=(a:unknown,b:unknown)=>JSON.stringify(a)!==JSON.stringify(b);
const bytes=(data:string)=>Uint8Array.from(atob(data),char=>char.charCodeAt(0));
function readPart(part:Blob):Promise<string>{
 return new Promise((resolve,reject)=>{
  const reader=new FileReader();
  reader.onload=()=>resolve(String(reader.result).split(',')[1]);
  reader.onerror=()=>reject(reader.error);
  reader.readAsDataURL(part);
 });
}
function saveFile(chunks:BlobPart[],name:string,mime:string){
 const url=URL.createObjectURL(new Blob(chunks,{type:mime})),link=document.createElement('a');
 link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
}

function taskRecord(task:SharedTask,projectId:string){
 const workspace=task.workspace||{state:task.state||'todo',components:task.notes.map(note=>({...note,type:'text',text:note.text||''}))};
 return {id:task.id,project_id:projectId,event_id:task.event_id,title:task.title,version:task.version,notes:task.description||'',workflow_state:task.workflow_state,
  deadline_spec:task.deadline_spec?.mode?task.deadline_spec:{mode:'absolute',date:{value:task.deadline||null,certainty:task.deadline?'confirmed':'unknown'}},
  workspace:{...workspace,components:(workspace.components||[]).map(component=>({...component,label:component.label||'子任务'}))}};
}

export const readPublicWorkspace=(code:string,signal?:AbortSignal)=>api<SharedProject>('public/projects/'+code+'?workspace=1',{signal});

export function createSharedWorkspace(first:SharedProject,role:string,publicCode?:string){
 const authorizedGrant=first.grant??(publicCode?{
  id:publicCode,host:'',guest:'',project_name:first.project.name,host_name:first.host_name||'',
  event_id:first.scope==='event'?first.events[0]?.id??null:null,event_name:null,access:'view' as const,status:'accepted' as const,expires:null,members:[],
 }:undefined);
 if(!authorizedGrant)throw noScope();
 const grant:ShareGrant=authorizedGrant;
 const projectId=first.project.id;
 const native=first.workspace_view===true;
 const full=first.full_access===true&&!publicCode;
 const editable=first.editable!==false&&grant.access==='edit'&&(full||['admin','manager','teacher','secretary','staff'].includes(role));
 const editProject=editable&&!grant.event_id;
 const showText=first.show_text??first.tasks.some(task=>task.notes.length>0);
 let initial:SharedProject|null=first,pending:Promise<SharedProject>|undefined;
 const additions=new Map<string,string>();
 function href(options:{event?:string|null;task?:string;view?:'timeline'|'summary';document?:string}={}){
  if(!publicCode)return sharedWorkspaceHref(grant.id,options);
  const query=new URLSearchParams();
  for(const [key,value] of Object.entries(options))if(value)query.set(key,value);
  return '/public/projects/'+publicCode+(query.size?'?'+query.toString():'');
 }
 const projectHref=(view?:'timeline'|'summary')=>href({view});
 const eventHref=(event:string,task?:string)=>href({event,task});
 function read(){
  if(initial){const value=initial;initial=null;return Promise.resolve(value);}
  if(!pending)pending=(publicCode?readPublicWorkspace(publicCode):shareRequest<SharedProject>({action:'project',grant:grant.id,workspace_view:true})).finally(()=>{pending=undefined;});
  return pending;
 }
 const projectRecord=(data:SharedProject)=>{
  if(data.project.id!==projectId)throw noScope();
  return {...data.project,tasks:data.tasks.map(task=>taskRecord(task,projectId)),events:data.events.map(event=>({
   ...event,project_id:projectId,agenda:event.agenda||[],location_spec:event.location_spec||{value:event.location,certainty:event.location?'confirmed':'unknown'},
  }))};
 };
 async function project(){return projectRecord(await read());}
 async function event(id:string){
  const parent=await project(),node=parent.events.find(item=>item.id===id);
  if(!node)throw noScope();
  return {project:parent,event:{...node,tasks:parent.tasks.filter(task=>task.event_id===id)}};
 }
 async function task(id:string){
  if(full)return operation<any>({kind:'task',task_id:id});
  const parent=await project(),item=parent.tasks.find(row=>row.id===id);
  if(!item)throw noScope();
  return {...item,project_name:parent.name,event:parent.events.find(node=>node.id===item.event_id)||null,can_edit:editable,
   uploads:[],references:[],assets:[],can_manage_gallery:false};
 }
 const change=<T,>(edit:Edit)=>shareRequest<T>({action:'change',grant:grant.id,change:edit});
 function operation<T=any>(request:Record<string,unknown>,signal?:AbortSignal){
  if(!full||!editable)return Promise.reject(noScope());
  return shareRequest<T>({action:'workspace_operation',grant:grant.id,operation:request},signal);
 }
 let peopleRequest:Promise<any[]>|undefined;
 function people(){
  if(!peopleRequest)peopleRequest=operation<any[]>({kind:'people'}).catch(error=>{peopleRequest=undefined;throw error;});
  return peopleRequest;
 }
 async function uploadFile(taskId:string,componentId:string|null,file:File,progress?:(value:number)=>void,signal?:AbortSignal,documentId?:string){
  const {id,part_size}=await operation<{id:string;part_size:number}>({kind:'upload_start',task_id:taskId,component_id:componentId,document_id:documentId,name:file.name,total:file.size},signal);
  let finishing=false;
  try{
   for(let offset=0;offset<file.size;){
    const data=await readPart(file.slice(offset,offset+part_size));
    const result=await operation<{received:number}>({kind:'upload_part',id,offset,data},signal);
    if(result.received<=offset)throw new Error('上传进度异常');
    offset=result.received;progress?.(offset);
   }
   finishing=true;
   type Status={state:string;result:{asset_id:string;version_id:string}|null};
   let status:Status;
   try{status=await operation<Status>({kind:'upload_finish',id},signal);}
   catch(error){if(signal?.aborted)throw error;status=await operation<Status>({kind:'upload_status',id},signal);}
   for(let count=0;status.state==='finishing'&&count<50;count++){
    await new Promise(resolve=>setTimeout(resolve,1200));
    status=await operation<Status>({kind:'upload_status',id},signal);
   }
   if(status.state!=='done'||!status.result)throw new Error('源组织未确认上传完成，请检查文件记录');
   return status.result;
  }catch(error){
   if(!finishing)await operation({kind:'upload_cancel',id}).catch(()=>{});
   throw error;
  }
 }
 async function downloadAsset(assetId:string,version?:string,name?:string){
  const chunks:Uint8Array<ArrayBuffer>[]=[];
  let offset=0;
  for(;;){
   const part=await operation<{data:string;total:number;next:number;version_id:string;mime:string;name:string}>({
    kind:'download_part',asset_id:assetId,version_id:version,offset,
   });
   chunks.push(bytes(part.data));
   if(part.next>=part.total){saveFile(chunks,name||part.name,part.mime);return;}
   if(part.next<=offset)throw new Error('源文件不完整');
   version=part.version_id;offset=part.next;
  }
 }
 async function exportFile(kind:string,name:string,mime='application/octet-stream',resource?:string){
  const file=await operation<{data?:string;name?:string;id?:string;total?:number}>({kind,...(kind==='media_download'?{media_id:resource}:{document_id:resource})});
  const chunks:BlobPart[]=[];
  if(file.data!==undefined)chunks.push(bytes(file.data));
  else if(file.id&&file.total){
   for(let offset=0;offset<file.total;){
    const part=await operation<{data:string;next:number}>({kind:'export_part',id:file.id,offset});
    if(part.next<=offset)throw new Error('下载文件不完整');
    chunks.push(bytes(part.data));offset=part.next;
   }
  }else throw new Error('未生成下载文件');
  saveFile(chunks,file.name||name,mime);
 }
 async function add(addition:Record<string,unknown>){
  const key=JSON.stringify(addition),request_id=additions.get(key)||browserId();
  additions.set(key,request_id);
  const result=await shareRequest<{id:string}>({action:'add',grant:grant.id,addition:{...addition,request_id}});
  additions.delete(key);
  return result;
 }
 async function rename(name:string,version:number){
  await change({kind:'project',id:projectId,version,fields:{name}});
  return project();
 }
 async function saveEvent(id:string,{expected_version:version,...settings}:any){
  if(native)return change<{version:number}>({kind:'event',id,version,update:settings});
  const time=settings.time_spec;
  await change({kind:'event',id,version,fields:{canonical_name:settings.canonical_name||'名称待定',location:settings.location_spec?.value||'',
   date:time?.date?.value||'',...(first.single_date?{}:{end_date:time?.end_date?.value||''}),start:time?.time_of_day?.start||'',end:time?.time_of_day?.end||''}});
  return {version:(await event(id)).event.version};
 }
 function addEvent(settings:any){
  return add({kind:'event',name:settings.canonical_name||'名称待定',event_type:settings.event_type,...(native?{settings}:{})});
 }
 function reorderEvents(expected_order:string[],event_ids:string[]){return change({kind:'order',id:projectId,version:first.project.version,update:{expected_order,event_ids}});}
 function saveAgenda(id:string,version:number,items:any[]){
  return change<{version:number;items:any[]}>({kind:'agenda',id,version,update:{items:items.map(({id,title,start_time_of_day,notes})=>({id,title,start_time_of_day,notes}))}});
 }
 async function saveTask(base:any,payload:any){
  if(full){
   const {title,notes,workspace,deadline_spec,event_time_spec,event_location_spec,event_expected_version,assignee_account_id}=payload;
   return change({kind:'task',id:base.id,version:base.version,update:{title,notes,workspace,deadline_spec,event_time_spec,event_location_spec,event_expected_version,assignee_account_id}});
  }
  const update:any={};
  if(payload.title!==undefined&&payload.title!==base.title)update.title=payload.title;
  if(payload.notes!==undefined&&payload.notes!==(base.notes||''))update.notes=payload.notes;
  if(payload.deadline_spec&&different(payload.deadline_spec,base.deadline_spec)){
   const {mode,date,offset_days}=payload.deadline_spec;
   update.deadline_spec={mode,date,offset_days};
  }
  const workspace=payload.workspace;
  if(workspace?.state&&workspace.state!==base.workspace?.state)update.status=workspace.state;
  const components=workspace?.components?.flatMap((item:any)=>{
   const old=base.workspace.components.find((component:any)=>component.id===item.id);
   if(!old)return [];
   const fields=Object.fromEntries(['label','state','text','time_spec'].filter(key=>item[key]!==undefined&&different(item[key],old[key])).map(key=>[key,item[key]]));
   return Object.keys(fields).length?[{...fields,id:item.id}]:[];
  });
  if(components?.length)update.components=components;
  if(payload.event_location_spec){update.event_location_spec=payload.event_location_spec;update.event_expected_version=payload.event_expected_version;}
  if(payload.event_time_spec){update.event_time_spec=payload.event_time_spec;update.event_expected_version=payload.event_expected_version;}
  if(!Object.keys(update).length)return;
  const target={id:base.id,version:base.version};
  if(native){await change({...target,kind:'task',update});return;}
  const {title,status,deadline_spec,components:changed,...unsupported}=update;
  if(Object.keys(unsupported).length||deadline_spec&&deadline_spec.mode!=='absolute')throw new Error('源组织升级后可修改此项');
  const fields={...(title?{title}:{}),...(status?{state:status}:{}),...(deadline_spec?{deadline:deadline_spec.date?.value||''}:{})};
  if(changed?.length===1&&Object.keys(fields).length===0&&Object.keys(changed[0]).length===2&&typeof changed[0].text==='string')
   await change({...target,kind:'text',fields:{component_id:changed[0].id,text:changed[0].text}});
  else if(!changed?.length)await change({...target,kind:'task',fields});
  else throw new Error('源组织升级后可同时保存这些修改');
 }
 async function timeline(){
  if(full&&!grant.event_id)return operation({kind:'timeline'});
  const data=await project();
  const events=data.events.map(node=>({type:'event',id:node.id,project_id:projectId,project_name:data.name,label:node.canonical_name||'名称待定',
   date:node.time_spec?.date?.value||null,end_date:node.time_spec?.end_date?.value,start_time:node.time_spec?.time_of_day?.start,
   end_time:node.time_spec?.time_of_day?.end,certainty:node.time_spec?.date?.certainty,assignee_ids:[]}));
  const tasks=data.tasks.map(item=>({type:'task',id:item.id,project_id:projectId,event_id:item.event_id,label:item.title,
   date:item.deadline_spec.effective_date||item.deadline_spec.date?.value||null,certainty:item.deadline_spec.date?.certainty||item.deadline_spec.certainty,
   workflow_state:taskState(item),assignee_ids:[]}));
  const items=[...events,...tasks];
  return {project:data,dated:items.filter(item=>item.date),pending:items.filter(item=>!item.date),people:[]};
 }
 async function summary(){
  if(full&&!grant.event_id)return operation({kind:'summary'});
  const data=await project();
  const publications=data.tasks.filter(item=>['post','news'].includes(item.workspace.template_key||'')||/推送|通讯稿/.test(item.title)).map(item=>({
   ...item,kind:item.workspace.template_key==='post'||/推送/.test(item.title)?'post':'news',files:[],
   texts:item.workspace.components.filter(component=>component.type==='text'&&component.text?.trim()).map(({label,text})=>({label,text})),
  }));
  return {project:data,photos:[],publications};
 }
 return {grant,projectId,editable,editProject,native,showText,singleDate:!!first.single_date,publicView:!!publicCode,full,display:first.display,hostOrigin:first.host_origin,
  href,projectHref,eventHref,project,event,task,timeline,summary,templates:first.templates,rename,saveEvent,addEvent,reorderEvents,saveAgenda,saveTask,
  operation,people,uploadFile,downloadAsset,exportFile,documentHref:(document:string)=>href({document}),
  remove:(type:'event'|'task'|'project',id:string)=>operation({kind:'remove',type,id}),
  addTask:(eventId:string|undefined,template:{key:string;name:string})=>add({kind:'task',event_id:eventId,template_key:template.key,name:template.name}),
  deadlines:<T,>(deadline_event:string,redundancy?:number)=>shareRequest<T>({action:'deadlines',grant:grant.id,deadline_event,redundancy}),
  saveDeadlines:(id:string,update:{expected_event_version:number})=>change({kind:'deadlines',id,version:update.expected_event_version,update}),
 };
}

export const SharedWorkspaceContext=createContext<ReturnType<typeof createSharedWorkspace>|null>(null);
export const useSharedWorkspace=()=>useContext(SharedWorkspaceContext);
