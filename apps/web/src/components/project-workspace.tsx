'use client';

import {useEffect,useState} from 'react';
import { useRouter, useSearchParams } from '@/lib/tenant-navigation';
import { api } from '@/lib/api';
import { ProjectHeader } from '@/components/project-header';
import { Empty, Shell } from '@/components/shell';
import {TaskMenu} from '@/components/workspace-ui';
import {EventEditor} from '@/components/event-editor';
import {TaskDialog} from '@/components/task-dialog-redesign';
import {ProjectTimeline} from '@/components/project-timeline';
import { useActor } from '@/lib/use-actor';
import {useSharedWorkspace} from '@/lib/shared-workspace';
import {useFeatures} from '@/lib/features';
import {useMotionSurface,useRetainedSurface} from '@/lib/motion';

export function ProjectWorkspace({id}:{id:string}) {
  const query = useSearchParams();
  const router = useRouter();
  const actor = useActor();
  const shared=useSharedWorkspace();
  const {flags,ready}=useFeatures();
  const motionEnabled=ready&&flags.animations;
  const [project, setProject] = useState<any>(null);
  const [task, setTask] = useState<string | null>(null);
  const {open:newEvent,setOpen:setNewEvent,showPanel:showEditor}=useMotionSurface(false,motionEnabled,'--motion-dialog-exit');
  const [menuEvent, setMenuEvent] = useState<string | null>(null);
  const visibleMenu=useRetainedSurface(menuEvent,motionEnabled,'--motion-dialog-exit');
  const [error, setError] = useState('');
  const editable = shared?shared.editable:!!actor && !['leader', 'guest'].includes(actor.role);
  const load = () => (shared?shared.project():api<any>(`projects/${id}`)).then(data=>{setProject(data);setError('');}).catch(e=>{if(shared)setProject(null);setError(e.message);});
  useEffect(() => { void load(); }, [id,shared]);
  useEffect(() => { setTask(query.get('task')); }, [query]);
  const events = project?.events || [];
  return <Shell title={project?.name || '项目'} header="project">
    {error && <p className="error-box" role="alert">{error}</p>}
    {!project ? !error&&<section className="panel"><Empty title="正在打开项目…" /></section> : <>
      <ProjectHeader project={project} onRenamed={setProject} />
      <ProjectTimeline events={events} tasks={project.tasks} openTask={setTask}
        editEvents={(shared?shared.editProject:editable)?()=>setNewEvent(true):undefined}
        editTasks={editable?setMenuEvent:undefined}/>
    </>}
    {showEditor && <EventEditor open={newEvent} projectId={id} events={events} close={() => setNewEvent(false)} saved={load} />}
    {visibleMenu && <TaskMenu key={visibleMenu} open={!!menuEvent} projectId={id} eventId={visibleMenu} close={() => setMenuEvent(null)} saved={load} />}
    <TaskDialog id={task} close={() => { setTask(null); router.replace(shared?shared.projectHref():`/projects/${id}`, { scroll: false }); }} changed={load} />
  </Shell>;
}
