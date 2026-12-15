'use client';
import {useEffect,useState} from 'react';
import {useParams,useSearchParams} from '@/lib/tenant-navigation';
import {createSharedWorkspace,readPublicWorkspace,SharedWorkspaceContext} from '@/lib/shared-workspace';
import {ProjectWorkspace} from '@/components/project-workspace';
import {EventWorkspace} from '@/components/event-workspace';
import {ProjectCalendarWorkspace} from '@/components/project-calendar-workspace';
import {ProjectSummaryWorkspace} from '@/components/project-summary-workspace';
import {Shell,Empty} from '@/components/shell';

export default function PublicProject(){
 const {code}=useParams<{code:string}>(),query=useSearchParams();
 const [workspace,setWorkspace]=useState<ReturnType<typeof createSharedWorkspace>>();
 const [error,setError]=useState('');
 useEffect(()=>{
  const controller=new AbortController();
  setWorkspace(undefined);setError('');
  if(!/^[a-f0-9]{48}$/.test(code)){setError('公开分享链接无效');return;}
  void readPublicWorkspace(code,controller.signal).then(data=>{
   if(!controller.signal.aborted)setWorkspace(createSharedWorkspace(data,'guest',code));
  }).catch(problem=>{if(!controller.signal.aborted)setError(problem.message);});
  return()=>controller.abort();
 },[code]);
 if(!workspace)return <Shell title="公开分享">{error?<p className="error-box" role="alert">{error}</p>:<Empty title="正在打开共享内容…"/>}</Shell>;
 const eventId=workspace.grant.event_id||query.get('event'),view=query.get('view');
 return <SharedWorkspaceContext.Provider value={workspace}>
  {view==='timeline'?<ProjectCalendarWorkspace id={workspace.projectId}/>:view==='summary'?<ProjectSummaryWorkspace id={workspace.projectId}/>:
   eventId?<EventWorkspace id={eventId}/>:<ProjectWorkspace id={workspace.projectId}/>}
 </SharedWorkspaceContext.Provider>;
}
