'use client';
import {useEffect,useRef,useState} from 'react';
import {X,Search} from 'lucide-react';
import {api,patch,post,remove} from '@/lib/api';
import {taskState,taskStatus} from '@/lib/workspace';
import {useFeatures} from '@/lib/features';
import {tasksInTemplateEvent,type OrganizationTemplate} from '@/lib/organization-templates';
import {TaskMark} from './task-mark';
import {useSharedWorkspace} from '@/lib/shared-workspace';

export function TaskCatalog({projectId,eventId,saved,category:initialCategory,template=false}:{projectId:string;eventId?:string;saved:()=>void|Promise<void>;category?:string;template?:boolean}){
 const {flags,ready}=useFeatures();
 const shared=useSharedWorkspace();
 const [templates,setTemplates]=useState<any[]>([]),[tasks,setTasks]=useState<any[]>([]),[category,setCategory]=useState(initialCategory||'全部');
 const [search,setSearch]=useState(''),[error,setError]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true);
 const active=useRef(false),generation=useRef(0);
 const version=useRef(0);
 const templatePath=`admin/templates/${projectId}`;
 function applyTemplateProject(project:OrganizationTemplate){
  const event=project.events.find(row=>row.id===eventId);
  if(!event)throw new Error('模板活动已移除');
  version.current=project.version;
  setTasks(tasksInTemplateEvent(event));
 }
 const load=async()=>{
  const seq=++generation.current;
  setLoading(true);setError('');
  try{
   const path=template?templatePath:eventId?`events/${eventId}`:`projects/${projectId}`;
   const [presets,scope]=shared?[shared.templates,eventId?(await shared.event(eventId)).event:await shared.project()]:
    await Promise.all([api<any[]>('task-templates'),api<any>(path)]);
   if(seq!==generation.current)return;
   setTemplates(presets);
   if(template)applyTemplateProject(scope);
   else setTasks((scope.tasks||[]).filter((task:any)=>eventId?task.event_id===eventId:!task.event_id));
  }catch(problem){if(seq===generation.current)setError((problem as Error).message);}
  finally{if(seq===generation.current)setLoading(false);}
 };
 useEffect(()=>{void load();return()=>{generation.current++;};},[projectId,eventId,flags.documents,template,shared]);
 const notify=async()=>{try{await saved();}catch{setError('任务已更新，页面刷新失败，请稍后刷新。');}};
 async function change(work:()=>Promise<void>,message:string){
  if(active.current)return;
  active.current=true;setBusy(true);setError('');
  try{await work();setMessage(message);await notify();}
  catch(problem){setError((problem as Error).message);}
  finally{active.current=false;setBusy(false);}
 }
 const changeTemplate=(payload:Record<string,unknown>)=>patch<OrganizationTemplate>(templatePath,{
  ...payload,event_id:eventId,expected_version:version.current,
 }).then(applyTemplateProject);
 function add(task:any){
  return change(async()=>{
   if(template){await changeTemplate({action:'add_task',template_key:task.key});return;}
   if(shared){await shared.addTask(eventId,task);await load();return;}
   const created=await post<any>('tasks',{project_id:projectId,event_id:eventId,title:task.name,template_key:task.key});
   setTasks(current=>[...current,{...created,title:created.title||task.name,workspace:{...created.workspace,template_key:task.key,category:task.category}}]);
   try{
    const fresh=await api<any>(`tasks/${created.id}`);
    setTasks(current=>current.map(item=>item.id===created.id?fresh:item));
   }catch{setError('任务已添加，状态读取失败，请重新加载列表。');}
  },`已添加「${task.name}」`);
 }
 function discard(task:any){
  if(shared&&!shared.full)return;
  return change(async()=>{
   if(template){await changeTemplate({action:'remove_task',task_id:task.id});return;}
   if(shared?.full)await shared.remove('task',task.id);else await remove(`task/${task.id}`);
   setTasks(current=>current.filter(item=>item.id!==task.id));
  },`已移除「${task.title}」${template?'':'，管理员可在回收站恢复'}`);
 }
 const categories=['全部',...new Set<string>(templates.map(t=>t.category))];
 const visible=templates.filter(t=>(t.key!=='document'||(shared?.full?shared.display?.documents:!shared&&ready&&flags.documents))&&(category==='全部'||category===t.category)&&t.name.toLowerCase().includes(search.trim().toLowerCase()));
 const sections=categories.slice(1).map(name=>({name,groups:(category==='全部'?['']:(['前期准备','物料','人员','后期'].includes(name)?['常用','特殊']:[''])).map(group=>({name:group,items:visible.filter(t=>t.category===name&&(!group||(t.group||'常用')===group))})).filter(g=>g.items.length)})).filter(s=>s.groups.length);
 return <div className="task-catalog-board">{error&&<div role="alert" className="error-box">{error}<button type="button" disabled={busy} className="btn btn-quiet btn-small" onClick={()=>void load()}>重新加载</button></div>}
 <div className="task-catalog-columns"><section className="task-catalog-existing"><div className="catalog-column-heading"><div><h3>已有任务</h3><small>{tasks.length} 项</small></div></div>{(!shared||shared.full)&&<p className="muted">右上角 × 可移除任务</p>}<div className="catalog-task-list" aria-label="已有任务">{tasks.map(t=><div className="catalog-task-tile" key={t.id}><TaskMark templateKey={t.workspace?.template_key} state={taskState(t)}/><strong title={t.title}>{t.title}</strong>{!template&&<small>{taskStatus(taskState(t)).label}</small>}{(!shared||shared.full)&&<button type="button" className="catalog-task-remove" aria-label={`移除${t.title}`} title="移除任务" disabled={busy||loading} onClick={()=>void discard(t)}><X size={12}/></button>}</div>)}{!tasks.length&&!loading&&<p className="catalog-empty">从右侧点选任务，开始准备活动。</p>}</div></section>
 <section className="task-catalog-available"><div className="catalog-column-heading"><h3>添加任务</h3></div>
  <label className="catalog-search"><Search size={15}/><input aria-label="搜索任务模板" placeholder="搜索任务模板" value={search} onChange={e=>setSearch(e.target.value)}/></label>
  <div className="catalog-category-tabs" aria-label="任务类别">{categories.map(c=><button type="button" key={c} aria-pressed={category===c} onClick={()=>setCategory(c)}>{c}</button>)}</div>
  <div className="catalog-candidates" aria-label="可添加任务">{sections.map(section=><section className="catalog-template-section" key={section.name} aria-label={section.name}><h4>{section.name}</h4>{section.groups.map(group=><div className="catalog-template-group" key={group.name}>{group.name&&<h5>{group.name}</h5>}<div className="catalog-group-grid">{group.items.map(t=><button type="button" className="catalog-task-tile catalog-task-add" key={t.key} disabled={busy||loading} title={t.description} aria-label={`添加${t.name}（${t.category}）`} onClick={()=>void add(t)}><TaskMark templateKey={t.key}/><strong>{t.name}</strong></button>)}</div></div>)}</section>)}{!visible.length&&!loading&&<p className="catalog-empty">没有符合条件的任务模板</p>}</div></section></div>
 <div className="catalog-live-status" role="status">{loading?'正在加载任务…':busy?'正在更新…':message}</div></div>;
}
