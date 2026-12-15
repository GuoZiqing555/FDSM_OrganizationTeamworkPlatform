'use client';

import {useEffect,useState} from 'react';
import {useActor} from '@/lib/use-actor';
import {useOrganizationBrand} from '@/lib/organization-brand';
import {shareRequest,type SharedProject} from '@/lib/organization-sharing';
import {createSharedWorkspace,SharedWorkspaceContext} from '@/lib/shared-workspace';
import {ProjectWorkspace} from './project-workspace';
import {EventWorkspace} from './event-workspace';
import {ProjectCalendarWorkspace} from './project-calendar-workspace';
import {ProjectSummaryWorkspace} from './project-summary-workspace';
import {Shell,Empty} from './shell';
import {OnlineDocumentEditor} from './online-document-editor';

export function SharedWorkspacePage({grantId,eventId,view,documentId}:{grantId:string;eventId:string|null;view:string|null;documentId?:string|null}){
 const actor=useActor(),brand=useOrganizationBrand();
 const [workspace,setWorkspace]=useState<ReturnType<typeof createSharedWorkspace>>();
 const [error,setError]=useState(''),[retry,setRetry]=useState(0);
 useEffect(()=>{
  if(!brand.managed||!actor?.id)return;
  const controller=new AbortController();
  setError('');setWorkspace(undefined);
  void shareRequest<SharedProject>({action:'project',grant:grantId,workspace_view:true},controller.signal).then(data=>{
   if(controller.signal.aborted)return;
   if(eventId&&!data.events.some(node=>node.id===eventId))throw new Error('该活动已移除或不在共享范围内');
   setWorkspace(createSharedWorkspace(data,actor.role));
  }).catch(problem=>{if(!controller.signal.aborted)setError(problem.message);});
  return()=>controller.abort();
 },[brand.managed,actor?.id,actor?.role,grantId,eventId,retry]);
 if(!workspace)return <Shell title={view==='timeline'?'时间线':view==='summary'?'活动总结':eventId?'活动':'项目'}>
  {error?<p className="error-box" role="alert">{error} <button type="button" className="btn btn-quiet btn-small" onClick={()=>setRetry(value=>value+1)}>重试</button></p>:
   <Empty title="正在打开共享内容…"/>}
 </Shell>;
 return <SharedWorkspaceContext.Provider value={workspace}>
  {documentId&&workspace.full?<Shell title="在线文档" className="shared-document-editor" header="none"><OnlineDocumentEditor id={documentId}/></Shell>:
   view==='timeline'?<ProjectCalendarWorkspace id={workspace.projectId}/>:view==='summary'?<ProjectSummaryWorkspace id={workspace.projectId}/>:
   eventId?<EventWorkspace id={eventId}/>:<ProjectWorkspace id={workspace.projectId}/>}
 </SharedWorkspaceContext.Provider>;
}
