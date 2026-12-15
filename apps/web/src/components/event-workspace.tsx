'use client';
import {browserId} from '@/lib/browser-id';

import {tenantLocalStorage} from '@/lib/tenant-path';

import {useCallback,useEffect,useState,useRef} from 'react';
import Link from '@/lib/tenant-navigation';
import {useSearchParams,useRouter} from '@/lib/tenant-navigation';
import {Plus,Clock3,MapPin} from 'lucide-react';
import {api,patch,remove,post} from '@/lib/api';
import {Shell} from '@/components/shell';
import {ToolToggle} from './phone/controls';
import {ProjectAddTask, ProjectTask, TaskMenu} from '@/components/workspace-ui';
import {EventEditor} from '@/components/event-editor';
import {TaskDialog} from '@/components/task-dialog-redesign';
import {useActor} from '@/lib/use-actor';
import {OnsiteTable,EventAgenda} from '@/components/event-tables';
import {LinkifiedText} from '@/components/linkified-text';
import {EventDeadlineManager} from '@/components/event-deadline-manager';
import {deadlineUnavailableReason} from '@/lib/deadline-timeline';
import {semesterLabel} from '@/lib/semesters';
import {eventLocation,eventSchedule,groupEventTasks,onsiteTasks} from '@/lib/event-overview';
import {activityTitle} from '@/lib/use-workspace-activities';
import {useFeatures} from '@/lib/features';
import {useLayoutMotion,useMotionSurface} from '@/lib/motion';
import {taskStates} from '@/lib/workspace';
import {SaveActivityTemplate} from '@/components/save-activity-template';
import {ShareButton} from '@/components/share-offering';
import {useSharedWorkspace} from '@/lib/shared-workspace';
import {Region} from './region';

const tableGroupPreference='event-task-table-grouping';

export function EventWorkspace({id}:{id:string}){
 const {flags:localFlags,ready}=useFeatures();
  const query=useSearchParams(),router=useRouter(),actor=useActor(),shared=useSharedWorkspace();
  const flags={...localFlags,...shared?.display};
  const flat=shared?.singleDate??(ready&&flags.workspace_mode==='two_level');
  const [event,setEvent]=useState<any>(null),[project,setProject]=useState<any>(null);
  const [templates,setTemplates]=useState<any[]>([]),[people,setPeople]=useState<any[]>([]);
  const saveQueue=useRef<Promise<void>>(Promise.resolve());
  const [menuCategory,setMenuCategory]=useState<string|undefined>();
  const {open:editing,setOpen:setEditing,showPanel:showEditor}=useMotionSurface(false,ready&&flags.animations,'--motion-dialog-exit');
  const {open:menu,setOpen:setMenu,showPanel:showMenu}=useMotionSurface(false,ready&&flags.animations,'--motion-dialog-exit');
  const [error,setError]=useState('');
  const [deadlines,setDeadlines]=useState(false);
  const [savingTemplate,setSavingTemplate]=useState(false);
  const boardGroupPreference='event-task-board-grouping:'+actor?.id;
  const [boardGrouped,setBoardGrouped]=useState(true);
  const boardMotion=useLayoutMotion<HTMLDivElement>('.project-task','both',boardGrouped);
  const [tableGrouped,setTableGrouped]=useState(true);
  const [now,setNow]=useState(()=>Date.now());
  const openTaskMenu=(category?:string)=>{setMenuCategory(category);setMenu(true);};
  useEffect(()=>{const timer=window.setInterval(()=>setNow(Date.now()),30000);return()=>window.clearInterval(timer);},[]);
  useEffect(()=>{
    try{
      setBoardGrouped(tenantLocalStorage.getItem(boardGroupPreference)!=='off');
      setTableGrouped(tenantLocalStorage.getItem(tableGroupPreference)!=='off');
    }
    catch{/* The switch still applies to the current page. */}
  },[boardGroupPreference]);
  const task=query.get('task');
  const load=useCallback(async()=>{
    try {
      if(shared){const data=await shared.event(id);setEvent(data.event);setProject(data.project);}
      else{
        const next=await api(`events/${id}`);
        setProject(await api(`projects/${next.project_id}`));setEvent(next);
      }
      setError('');
    }catch(e:any){if(shared){setEvent(null);setProject(null);}setError(e.message);}
  },[id,shared]);
  useEffect(()=>{setEvent(null);setProject(null);void load();},[load]);
  useEffect(()=>{if(shared){setTemplates(shared.templates);setPeople([]);if(shared.full)void shared.people().then(setPeople).catch(e=>setError(e.message));return;}
   Promise.allSettled([api('task-templates'),api('directory')]).then(([catalog,directory])=>{
    if(catalog.status==='fulfilled')setTemplates(catalog.value);
    if(directory.status==='fulfilled')setPeople(directory.value);
    if(catalog.status==='rejected'||directory.status==='rejected')setError('部分任务模板或人员信息加载失败，请刷新重试。');
  });},[shared]);
  const editable=ready&&(shared?shared.editable:!!actor&&!['leader','guest'].includes(actor.role));
  const editText=editable&&(!shared||shared.showText&&shared.native);
  const eventPath=shared?shared.eventHref(id):`/events/${id}`;
  const pendingAssignment=!flat&&!shared&&event?.project_assignment_pending;
  const deadlineBlocked=deadlineUnavailableReason(event,now);
  const open=(taskId:string)=>router.push(shared?shared.eventHref(id,taskId):`${eventPath}?task=${taskId}`,{scroll:false});
  const saveTask=(task:any,change:any)=>{
    const run=saveQueue.current.catch(()=>{}).then(async()=>{
      const fresh=await (shared?shared.task(task.id):api<any>(`tasks/${task.id}`)),workspace={...(fresh.workspace||{})};
      const body:any={expected_version:fresh.version};
      if(change.title!==undefined)body.title=change.title;
      if(change.content!==undefined){
        const components=[...(workspace.components||[])];
        const index=change.component_id?components.findIndex((c:any)=>c.id===change.component_id):components.findIndex((c:any)=>['text','check'].includes(c.type));
        if(index>=0){components[index]={...components[index],text:change.content};workspace.components=components;}
        else if(change.component_id==='notes'||change.use_notes||flags.task_card_mode==='simple'||shared&&!shared.full)body.notes=change.content;
        else workspace.components=[...components,{id:browserId(),type:'text',label:'现场说明',state:'todo',text:change.content,assignee_ids:[],asset_ids:[]}];
      }
      if(change.assignee_ids!==undefined){workspace.assignee_ids=change.assignee_ids;body.assignee_account_id=null;}
      if(change.state!==undefined)workspace.state=change.state;
      if(change.deadline_spec!==undefined)body.deadline_spec=change.deadline_spec;
      if(change.content!==undefined||change.assignee_ids!==undefined||change.state!==undefined)body.workspace=workspace;
      if(shared)await shared.saveTask(fresh,body);else await patch(`tasks/${task.id}`,body);
      await load();
    });saveQueue.current=run;return run;
  };
  const deleteTask=async(task:any)=>{if(!confirm(`删除“${task.title}”？任务会移入回收站。`))return;if(shared?.full)await shared.remove('task',task.id);else await remove(`task/${task.id}`);await load();};
  const schedule=eventSchedule(event?.time_spec),location=eventLocation(event||{});
  const tasks=(event?.tasks||[]).filter((t:any)=>!t.deleted_at);
  const taskGroups=boardGrouped||tableGrouped?groupEventTasks(tasks,templates):undefined;
  const boardGroups=boardGrouped&&taskGroups?.length?taskGroups:[{category:'',tasks}];
  const groupToggle=(checked:boolean,setChecked:(value:boolean)=>void,preference:string)=><label className="event-group-toggle"><input type="checkbox" role="switch" checked={checked} onChange={e=>{
    const value=e.target.checked;
    setChecked(value);
    try{tenantLocalStorage.setItem(preference,value?'on':'off');}catch{/* The current view is already updated. */}
  }}/>按类别分组</label>;
  const personnel=onsiteTasks(tasks,templates,'人员'),materials=onsiteTasks(tasks,templates,'物料');
  const heading=flat&&project?activityTitle(project.name,event?.canonical_name):event?.canonical_name||'活动';
  const tableAccess={editable,textEditable:editText,assignable:!shared||shared.full,deleteTask:!shared||shared.full?deleteTask:undefined};

  return <Shell header="project" title={heading}><div className="event-overview">
    <header className="project-heading">
      <div className="project-heading-top">
        <nav className="project-breadcrumb" aria-label="当前位置">{shared?.publicView?<span>公开分享</span>:<Link href="/projects">工作台</Link>}{pendingAssignment?<><span>›</span><Link href="/projects/pending">待整理</Link></>:!flat&&project&&!shared?.grant.event_id&&<><span>›</span><Link href={shared?shared.projectHref():`/projects/${project.id}`}>{project.name}</Link></>}<span>›</span><span aria-current="page">{heading}</span></nav>
        {event&&<nav className="project-heading-actions" aria-label="活动操作">
          <ToolToggle/>
          <Region name="event.actions" items={{
           edit:editable&&<button onClick={()=>setEditing(true)}>编辑活动</button>,
           tasks:editable&&<button onClick={()=>openTaskMenu()}>添加任务</button>,
           deadlines:editable&&(!shared||shared.native)&&<button disabled={!!deadlineBlocked} title={deadlineBlocked||'调整活动任务的截止日期'} onClick={()=>{const reason=deadlineUnavailableReason(event);if(reason){setError(reason);return;}setDeadlines(true);}}>管理 DDL</button>,
           sheet:(!shared||shared.full)&&ready&&flags.documents&&<button onClick={async()=>{try{const r=shared?await shared.operation({kind:'event_sheet',event_id:id}):await post<any>(`events/${id}/online-sheet`);router.push(shared?shared.documentHref(r.id):`/documents/${r.id}`);}catch(e:any){setError(e.message);}}}>用在线 Excel 打开</button>,
           timeline:!flat&&!pendingAssignment&&<Link href={shared?shared.projectHref('timeline'):`/projects/${event.project_id}/timeline`}>时间线</Link>,
           saveTemplate:!shared&&project&&!project.system_key&&ready&&flags.project_templates&&editable&&<button type="button" onClick={()=>setSavingTemplate(true)}>{event.organization_template_event_id?'更新模板':'存为模板'}</button>,
           share:!shared&&project&&!project.system_key&&<ShareButton admin={actor?.role==='admin'} scope={{projectId:project.id,eventId:event.id,name:heading}}/>,
           sharing:shared&&!shared.publicView&&actor?.role==='admin'&&<Link href="/sharing">共享授权</Link>,
          }}/>
        </nav>}
      </div>
      <div className="project-heading-title" data-motion-entry="page"><h1>{editable&&event?<button onClick={()=>setEditing(true)} title="编辑活动名称">{heading}</button>:heading}{event?.name_tentative&&<small className="event-name-tentative">暂定</small>}</h1>{project&&<p>{project.semester_year?semesterLabel(project):'学期待定'}{shared&&<small className="shared-origin">共享自 {shared.grant.host_name}</small>}</p>}</div>
    </header>
    {error&&<p className="error-box" role="alert">{error}</p>}
    {!event&&!error&&<p className="muted">正在加载活动…</p>}
    {event&&<>
      <Region name="event.sections" items={{
      facts:<section className="event-facts" data-motion-entry="facts" aria-label="活动时间与地点">
        <div><Clock3 size={19}/><div><h2>活动时间</h2><p>{schedule.date}</p><span>{schedule.time}</span>{editable&&<button className="event-subtle-action" onClick={()=>setEditing(true)}>调整时间</button>}</div></div>
        <div><MapPin size={19}/><div><h2>活动地点</h2><p><LinkifiedText text={location.text}/></p>{location.tasks.length>0?<button className="event-subtle-action" onClick={()=>open(location.tasks[0].id)}>查看地点任务 ↗</button>:editable&&<button className="event-subtle-action" onClick={()=>openTaskMenu('基本')}>添加地点任务</button>}</div></div>
      </section>,
      tasks:(tasks.length>0||editable)&&<section className="event-section event-task-board" data-motion-entry="task-board" aria-labelledby="event-task-board-title">
        <div className="event-section-heading">
          <h2 id="event-task-board-title">活动任务 <small>{tasks.length} 项</small></h2>
          <div className="event-task-board-tools">
          <div className="event-status-key">{taskStates.map(state=><span key={state.key}><i data-task-state={state.key} aria-hidden="true"/>{state.label}</span>)}</div>
          {tasks.length>0&&groupToggle(boardGrouped,value=>{boardMotion.capture();setBoardGrouped(value);},boardGroupPreference)}
          </div>
        </div>
        <div ref={boardMotion.ref} className={boardGrouped&&tasks.length?'event-task-board-groups':undefined}>{boardGroups.map(({category,tasks},index)=><div className="event-task-board-group" key={category}>
          {category&&<h3>{category}</h3>}
          <div className="event-overview-task-grid">
           {tasks.map((task:any)=><ProjectTask key={task.id} task={task} onOpen={()=>open(task.id)}/>)}
           {editable&&index===boardGroups.length-1&&<ProjectAddTask onOpen={()=>openTaskMenu()}/>}
          </div>
        </div>)}</div>
      </section>,
      progress:<section className="event-section" data-motion-entry="task-progress" aria-labelledby="event-tasks-title">
        <div className="event-section-heading"><h2 id="event-tasks-title">任务进度表 <small>{tasks.length} 项</small></h2>
          {tasks.length>0&&groupToggle(tableGrouped,setTableGrouped,tableGroupPreference)}
        </div>
        {tasks.length?<OnsiteTable defaultDepartments={event.assignee_departments} tasks={tasks} groups={tableGrouped?taskGroups:undefined} people={people} kind="progress" event={event} open={open} {...tableAccess} save={saveTask}/>:<p className="event-list-empty">还没有活动任务。</p>}
      </section>,
      people:ready&&flags.event_people&&<section className="event-section" aria-labelledby="event-people-title">
        <div className="event-section-heading"><div><h2 id="event-people-title">现场人员表 <small>{personnel.length} 个岗位</small></h2><p>名单与安排同步自人员任务。</p></div>{editable&&<button className="event-subtle-action event-add-action" onClick={()=>openTaskMenu('人员')}><Plus size={14}/>新增岗位</button>}</div>
        {personnel.length?<OnsiteTable defaultDepartments={event.assignee_departments} tasks={personnel} people={people} kind="people" open={open} {...tableAccess} save={saveTask}/>:<div className="event-list-empty">还没有现场人员任务。{editable&&<button className="event-subtle-action" onClick={()=>openTaskMenu('人员')}>添加摄影师、主持人等岗位</button>}</div>}
      </section>,
      materials:ready&&flags.event_materials&&<section className="event-section" aria-labelledby="event-materials-title">
        <div className="event-section-heading"><div><h2 id="event-materials-title">现场物料清单 <small>{materials.length} 项</small></h2><p>与物料任务同步，点击名称查看文件、准备情况和备注。</p></div>{editable&&<button className="event-subtle-action event-add-action" onClick={()=>openTaskMenu('物料')}><Plus size={14}/>新增物料</button>}</div>
        {materials.length?<OnsiteTable defaultDepartments={event.assignee_departments} tasks={materials} people={people} kind="materials" open={open} {...tableAccess} save={saveTask}/>:<div className="event-list-empty">还没有现场物料任务。{editable&&<button className="event-subtle-action" onClick={()=>openTaskMenu('物料')}>添加签到表、PPT 等物料</button>}</div>}
      </section>,
      agenda:<EventAgenda key={event.id} event={event} editable={editText} saved={load}/>,
      }}/>
      {savingTemplate&&project&&<SaveActivityTemplate activity={event} project={project} close={()=>setSavingTemplate(false)}/>}
      {showEditor&&<EventEditor open={editing} event={event} projectId={event.project_id} single={flat||pendingAssignment||!!shared?.grant.event_id} close={()=>setEditing(false)} saved={load} deleted={pendingAssignment?()=>router.replace('/projects/pending'):flat?()=>router.replace('/projects'):undefined}/>}
      {showMenu&&<TaskMenu open={menu} category={menuCategory} projectId={event.project_id} eventId={id} close={()=>setMenu(false)} saved={load}/>}
      {deadlines&&<EventDeadlineManager eventId={id} changed={load} close={()=>setDeadlines(false)}/>}
    </>}
    <TaskDialog id={task} close={()=>router.replace(eventPath,{scroll:false})} changed={load}/>
  </div></Shell>;
}
