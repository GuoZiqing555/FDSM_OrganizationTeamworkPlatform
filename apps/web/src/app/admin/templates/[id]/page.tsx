'use client';

import {useCallback,useEffect,useState} from 'react';
import {useParams} from '@/lib/tenant-navigation';
import {Empty,Shell} from '@/components/shell';
import {ProjectHeader} from '@/components/project-header';
import {ProjectTimeline} from '@/components/project-timeline';
import {TaskMenu} from '@/components/workspace-ui';
import {EventEditor} from '@/components/event-editor';
import {TaskDialog} from '@/components/task-dialog-redesign';
import {api} from '@/lib/api';
import {templateEventForEditor,tasksInTemplateEvent,type OrganizationTemplate} from '@/lib/organization-templates';

type OpenEditor={kind:'events';eventId?:string}|{kind:'catalog';eventId:string}|{kind:'task';eventId:string;taskId:string};

export default function TemplateProjectPage(){
 const {id}=useParams<{id:string}>();
 const [project,setProject]=useState<OrganizationTemplate>();
 const [editor,setEditor]=useState<OpenEditor>();
 const [error,setError]=useState('');
 const load=useCallback(async()=>{
  try{
   setProject(await api<OrganizationTemplate>(`admin/templates/${id}`));
   setError('');
  }catch(problem){setError((problem as Error).message);}
 },[id]);
 useEffect(()=>{
  setEditor(undefined);
  void load();
 },[load]);
 if(project?.id!==id)return <Shell title="项目模板">
  {error?<p className="error-box" role="alert">{error}</p>:<Empty title="正在读取项目模板…"/>}
 </Shell>;

 const events=project.events.map(event=>templateEventForEditor(event,project.version));
 const tasks=project.events.flatMap(tasksInTemplateEvent);
 const close=()=>setEditor(undefined);
 return <Shell title={project.name} header="project">
  <ProjectHeader project={project} onRenamed={setProject} template/>
  {error&&<p className="error-box" role="alert">{error}</p>}
  <ProjectTimeline events={events} tasks={tasks}
   selectEvent={eventId=>setEditor({kind:'events',eventId})}
   openTask={(taskId,eventId)=>{if(eventId)setEditor({kind:'task',taskId,eventId});}}
   editEvents={()=>setEditor({kind:'events'})}
   editTasks={eventId=>setEditor({kind:'catalog',eventId})}/>
  {editor?.kind==='events'&&<EventEditor projectId={id} template events={events}
   event={events.find(event=>event.id===editor.eventId)} close={close} saved={load}/>}
  {editor?.kind==='catalog'&&<TaskMenu projectId={id} eventId={editor.eventId} template close={close} saved={load}/>}
  {editor?.kind==='task'&&<TaskDialog id={editor.taskId} templateScope={{projectId:id,eventId:editor.eventId}} close={close} changed={load}/>}
 </Shell>;
}
