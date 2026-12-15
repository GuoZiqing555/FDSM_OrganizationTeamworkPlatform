'use client';
import {tenantPath} from '@/lib/tenant-path';

import Link from '@/lib/tenant-navigation';
import {useCallback,useEffect,useState} from 'react';
import {Plus,ArrowLeft,ArrowRight,ChevronRight,FolderInput,FolderPlus,LayoutTemplate,Link2} from 'lucide-react';
import {api,patch,post,remove} from '@/lib/api';
import {Shell,Empty} from '@/components/shell';
import {Overlay} from '@/components/workspace-ui';
import {Region} from '@/components/region';
import {FilterToggle} from '@/components/phone/controls';
import {usePhone} from '@/lib/phone';
import {useActor} from '@/lib/use-actor';
import {organizationCan} from '@/lib/organization-permissions';
import {useFeatures,type WorkspaceMode} from '@/lib/features';
import {useLayoutMotion,useMotionSurface} from '@/lib/motion';
import {useDepartments} from '@/lib/use-departments';
import {activityHasPassed,activityTitle,useWorkspaceActivities,type ActivityCard} from '@/lib/use-workspace-activities';
import {currentSemester,semesterKey,semesterLabel,semesterRank} from '@/lib/semesters';
import {useOrganizationBrand} from '@/lib/organization-brand';
import {activityTypes,type OrganizationTemplateSummary} from '@/lib/organization-templates';
import {shareRequest,type SharedEvent,type SharedWorkbench} from '@/lib/organization-sharing';
import {RedeemShare} from '@/components/share-offering';

const freshDraft=()=>({name:'',event_name:'',event_date:'',owner_org_unit:'',departments:'',event_type:'offline_activity',...currentSemester(),completion_override:null as boolean|null});
function semesterOptions(rows:any[]){return [...new Map([currentSemester(),...rows].map(p=>[semesterKey(p),p])).values()].sort((a,b)=>semesterRank(b)-semesterRank(a));}

type WorkbenchCard={key:string;href:string;name:string;project:any;activity?:Pick<ActivityCard,'time_spec'>;host?:string;related:boolean};
const timeOrder=(time?:ActivityCard['time_spec'])=>time?.date?.value?`${time.date.value}T${time.time_of_day?.start||'00:00'}`:'9999';

export default function Projects(){
 const DEPARTMENTS=useDepartments();
 const actor=useActor(),{ready,flags}=useFeatures();
 const {managed}=useOrganizationBrand();
 const flat=ready&&flags.workspace_mode==='two_level';
 const {data:activityView,error:activityError}=useWorkspaceActivities(flat);
 const [items,setItems]=useState<any[]>([]),[loaded,setLoaded]=useState(false);
 const [pendingCount,setPendingCount]=useState<number>();
 const [templateState,setTemplateState]=useState<'idle'|'loading'|'ready'|'failed'>('idle');
 const [organizationTemplates,setOrganizationTemplates]=useState<OrganizationTemplateSummary[]>([]);
 const [preset,setPreset]=useState<string|null>(null);
 const [stepMotion,setStepMotion]=useState<'back'|'forward'>();
 const [templateEvent,setTemplateEvent]=useState('');
 const [creationMode,setCreationMode]=useState<WorkspaceMode>('three_level');
 const {open,setOpen,showPanel}=useMotionSurface(false,ready&&flags.animations,'--motion-dialog-exit');
 const [editing,setEditing]=useState<any>(null),[draft,setDraft]=useState<any>(freshDraft);
 const [error,setError]=useState(''),[busy,setBusy]=useState(false);
 const [term,setTerm]=useState(''),[department,setDepartment]=useState(''),[search,setSearch]=useState('');
 const [sortBy,setSortBy]=useState<'date'|'name'>('date');
 const reorder=useLayoutMotion<HTMLDivElement>('.project-grid > .project-card','both',sortBy);
 const [now,setNow]=useState(()=>Date.now());
 const [shared,setShared]=useState<SharedWorkbench>(),[sharedError,setSharedError]=useState('');
 const loadShared=useCallback(async(signal?:AbortSignal)=>{
  if(!managed||!actor?.id)return;
  try{const result=await shareRequest<SharedWorkbench>({action:'workbench'},signal);if(!signal?.aborted){setShared(result);setSharedError('');}}
  catch(problem){if(!signal?.aborted)setSharedError((problem as Error).message);}
 },[managed,actor?.id]);
 useEffect(()=>{
  const controller=new AbortController(),refresh=()=>void loadShared(controller.signal);
  refresh();window.addEventListener('focus',refresh);
  return()=>{controller.abort();window.removeEventListener('focus',refresh);};
 },[loadShared]);
 useEffect(()=>{
  if(!flat)return;
  const tick=()=>setNow(Date.now());
  tick();
  const timer=window.setInterval(tick,15000);
  window.addEventListener('focus',tick);
  return()=>{clearInterval(timer);window.removeEventListener('focus',tick);};
 },[flat]);
 const load=useCallback(async(signal?:AbortSignal)=>{
  try{
   const [rows,pending]=await Promise.all([
    api<any[]>('projects?workbench=1',{signal}),
    ready&&!flat?api<{total:number}>('workspace/pending-activities?summary=1',{signal}):undefined,
   ]);
   if(!signal?.aborted){setItems(rows);setLoaded(true);setPendingCount(pending?.total);}
  }catch(e){if(!signal?.aborted)setError((e as Error).message);}
 },[ready,flat]);
 useEffect(()=>{
  const controller=new AbortController(),refresh=()=>void load(controller.signal);
  refresh();window.addEventListener('focus',refresh);
  return()=>{controller.abort();window.removeEventListener('focus',refresh);};
 },[load]);
 const single=!editing&&creationMode==='two_level';
 const choosing=open&&!editing&&preset===null;
 const choosingTemplate=open&&!editing&&preset==='__templates';
 const chosenTemplate=organizationTemplates.find(row=>row.id===preset);
 const availableTemplates=organizationTemplates.filter(row=>row.events.length>0);
 const existingGroup=chosenTemplate&&items.find(project=>project.organization_template_id===chosenTemplate.id&&semesterKey(project)===semesterKey(draft));
 const onlyEvent=chosenTemplate?.events.length===1?chosenTemplate.events[0]:undefined;
 const selectedEvent=templateEvent||((single||existingGroup)?onlyEvent?.id:undefined);
 const createsActivity=single||!!selectedEvent;
 async function loadTemplates(){
  setTemplateState('loading');
  try{
   setOrganizationTemplates(await api<OrganizationTemplateSummary[]>('organization/templates'));
   setTemplateState('ready');
  }
  catch{setTemplateState('failed');}
 }
 useEffect(()=>{if(choosingTemplate&&ready&&flags.project_templates&&templateState==='idle')void loadTemplates();},[choosingTemplate,ready,flags.project_templates,templateState]);
 const canDelete=organizationCan(actor,'project_delete',['admin','teacher']);
 const editable=actor&&!['leader','guest'].includes(actor.role);
 function startEdit(p:any){setError('');setStepMotion(undefined);setEditing(p);setDraft({...p,departments:(p.related_departments||[]).join('、')});setOpen(true);}
 function startNew(){setError('');setStepMotion(undefined);setEditing(null);setPreset(null);setTemplateEvent('');setTemplateState('idle');setCreationMode(flags.workspace_mode);setDraft(freshDraft());setOpen(true);}
 function selectActivity(id:string){
  setTemplateEvent(id);
  const selected=chosenTemplate?.events.find(event=>event.id===id);
  setDraft({...draft,...(single?{name:selected?.name||''}:{event_name:selected?.name||''}),event_type:selected?.event_type||'offline_activity'});
 }
 function goBack(){setError('');setStepMotion('back');setPreset(chosenTemplate?'__templates':null);setTemplateEvent('');}
 function advance(value:string){setStepMotion('forward');setPreset(value);}
 async function save(e:React.FormEvent){
  e.preventDefault();if(busy||choosing||choosingTemplate)return;setBusy(true);setError('');
  const name=draft.name.trim();
  const body={name:single&&chosenTemplate?chosenTemplate.name:name,owner_org_unit:draft.owner_org_unit,related_departments:draft.departments.split(/[,，、]/).map((x:string)=>x.trim()).filter(Boolean),semester_year:Number(draft.semester_year),semester_season:draft.semester_season,completion_override:single?null:draft.completion_override??null};
  try{
   if(editing){await patch(`projects/${editing.id}`,{...body,expected_version:editing.version});setOpen(false);setEditing(null);await load();}
   else{
    const endpoint=chosenTemplate?`organization/templates/${chosenTemplate.id}/instantiate`:'projects';
    const p=await post<{id:string;event_id?:string}>(endpoint,{
     ...body,expected_workspace_mode:creationMode,
     ...(chosenTemplate?{event_template_id:selectedEvent,expected_version:chosenTemplate.version}:{}),
     ...(createsActivity?{event_type:draft.event_type,event_name:(single?name:draft.event_name.trim())||undefined,event_date:draft.event_date||undefined}:{}),
    });
    location.href=tenantPath(p.event_id?`/events/${p.event_id}`:`/projects/${p.id}`);
   }
  }catch(e:any){setError(e.message);}finally{setBusy(false);}
 }
 async function toggleEnded(p:any){setBusy(true);setError('');try{await patch(`projects/${p.id}`,{expected_version:p.version,completion_override:!p.is_ended});await load();}catch(e:any){setError(e.message);}finally{setBusy(false);}}
 async function del(p:any){if(!confirm(`将「${p.name}」移入回收站？管理员可以恢复。`))return;setBusy(true);try{await remove(`project/${p.id}`);await load();}catch(e:any){setError(e.message);}finally{setBusy(false);}}
 const matches=(p:any)=>(!term||semesterKey(p)===term)&&(!department||(department==='__none'? !p.owner_org_unit:p.owner_org_unit===department))&&
  (p.project_name?activityTitle(p.project_name,p.name):p.name).toLocaleLowerCase().includes(search.trim().toLocaleLowerCase());
 const localCards=(flat?activityView?.activities||[]:items).filter(matches).map<WorkbenchCard>(project=>({
  key:project.id,href:flat?`/events/${project.id}`:`/projects/${project.id}`,
  name:flat?activityTitle(project.project_name,project.name):project.name,project,activity:flat?project:undefined,related:project.is_related,
 }));
 const departments=[...items,...(activityView?.activities||[]),...(activityView?.standalone_projects||[]),...(shared?.items.map(item=>item.project)||[])];
 const sharedCards=(shared?.items||[]).flatMap<WorkbenchCard>(item=>{
  const {project,events}=item;
  if(term&&semesterKey(project)!==term||department&&(department==='__none'?!!project.owner_org_unit:project.owner_org_unit!==department))return [];
  const searchText=search.trim().toLocaleLowerCase();
  const href='/sharing?grant='+item.grant;
  if(!flat||!events.length){
   if(![project.name,...events.map(event=>event.canonical_name)].some(name=>name?.toLocaleLowerCase().includes(searchText)))return [];
   return [{key:item.grant,href,name:project.name,project,host:item.host_name,related:true}];
  }
  return events.flatMap(activity=>{
   const name=activityTitle(project.name,activity.canonical_name||undefined);
   return name.toLocaleLowerCase().includes(searchText)?[{key:item.grant+activity.id,href:href+'&event='+activity.id,name,project,host:item.host_name,activity,related:true}]:[];
  });
 });
 const allCards=[...localCards,...sharedCards];
 if(flat)allCards.sort((left,right)=>{
  const byName=left.name.localeCompare(right.name,'zh-CN',{numeric:true});
  return sortBy==='name'?byName:timeOrder(left.activity?.time_spec).localeCompare(timeOrder(right.activity?.time_spec))||byName;
 });
 const standaloneProjects=(activityView?.standalone_projects||[]).filter(matches);
 const groups=[{name:'我关联的',rows:allCards.filter(p=>!p.project.is_ended&&p.related)},{name:'我未关联的',rows:allCards.filter(p=>!p.project.is_ended&&!p.related)},{name:'已结束',rows:allCards.filter(p=>p.project.is_ended)}];
 const phone=usePhone();
 const [groupIndex,setGroupIndex]=useState<number|null>(null);
 const selected=groupIndex??Math.max(0,groups.findIndex(group=>group.rows.length));
 const selectedDepartments=()=>String(draft.departments||'').split(/[,，、]/).map((x:string)=>x.trim()).filter(Boolean);
 const cards=(list:WorkbenchCard[],index:number)=>list.length?<div className="project-grid large" data-motion-entry="collection" data-motion-order={index}>{list.map(({key,href,name,project:p,activity,host})=>{
  const title=<span className="workbench-card-heading"><span>{name}</span>{host&&<small className="shared-origin">共享自 {host}</small>}</span>;
  return <article data-motion-key={key} className={`project-card ${flat?'activity-card':''}`} key={key}>
  <Link className="project-card-main" href={href}>{flat?<>
   <h4 className="activity-card-title">{activity&&<i className="activity-card-dot" data-passed={activityHasPassed(activity,now)} aria-hidden="true"/>}{title}</h4>
   <div className="activity-card-schedule"><span>{semesterLabel(p)}</span>{activity&&<><span aria-hidden="true">·</span><span>{activityHint(activity)}</span></>}</div>
   <div className="activity-card-meta"><span className="activity-department">{p.owner_org_unit||'未指定部门'}</span><ArrowRight size={16} aria-hidden="true"/></div>
  </>:<>
   <span className="project-symbol">{p.name.slice(0,1)}</span><h4>{title}</h4>
   <div className="project-card-semester">{semesterLabel(p)}{p.ended_automatically&&<span>学期已结束</span>}</div>
   <p>负责部门：{p.owner_org_unit||'未指定'}</p><small>{p.related_departments?.join(' · ')}</small><ArrowRight size={16}/>
  </>}</Link>
  {!host&&!flat&&(editable||canDelete)&&!p.system_key&&<div className="project-card-actions"><Region name="workbench.card.actions" items={{
   editAndLifecycle:editable&&<><button disabled={busy} className="btn btn-quiet" onClick={()=>startEdit(p)}>编辑</button><button disabled={busy} className="btn btn-quiet" onClick={()=>void toggleEnded(p)}>{p.is_ended?'恢复进行':'标记结束'}</button></>,
   remove:canDelete&&<button disabled={busy} className="btn btn-quiet danger-text" onClick={()=>void del(p)}>删除</button>,
  }}/></div>}
 </article>})}</div>:<Empty title={(flat?activityView:loaded)?'暂无符合条件的项目':'正在加载项目…'}/>;
 const dialogTitle=preset==='__share'?'获取别的组织的项目':choosingTemplate?'项目模板':editing?'编辑项目':single?'新建活动':'新建项目';
 return <Shell title="工作台" contentRef={reorder.ref} action={<Region name="workbench.actions" items={{
   sort:flat&&<select className="activity-sort" aria-label="活动排列方式" value={sortBy} onChange={e=>{reorder.capture();setSortBy(e.target.value==='name'?'name':'date');}}><option value="date">按时间</option><option value="name">按名称</option></select>,
   create:editable&&<button className="btn btn-primary" disabled={!ready} onClick={startNew}><Plus size={16}/>{flat?'新建活动':'新建项目'}</button>,
  }}/>}>
  {!open&&(error||activityError)&&<p className="error-box" role="alert">{error||activityError}</p>}
  <div className="project-filters" data-filter-panel><FilterToggle values={[term,department]}/><label>学期<select value={term} onChange={e=>setTerm(e.target.value)}><option value="">所有学期</option>{semesterOptions(departments).map(p=><option key={semesterKey(p)} value={semesterKey(p)}>{semesterLabel(p)}</option>)}</select></label>
   <label>负责部门<select value={department} onChange={e=>setDepartment(e.target.value)}><option value="">所有部门</option><option value="__none">未指定</option>{[...new Set([...DEPARTMENTS,...departments.map(p=>p.owner_org_unit).filter(Boolean)])].map(d=><option key={d} value={d}>{d}</option>)}</select></label>
   <label className="project-search">名称<input type="search" value={search} placeholder={flat?'搜索项目或活动名称':'搜索项目名称'} onChange={e=>setSearch(e.target.value)}/></label><button className="btn btn-quiet" onClick={()=>{setTerm('');setDepartment('');setSearch('');}}>清除筛选</button>
  </div>
  {managed&&(shared?.unavailable||sharedError)&&<p className="muted" role="status">{sharedError||'部分共享项目暂时无法连接。'} <button className="btn btn-quiet btn-small" onClick={()=>void loadShared()}>刷新</button></p>}
  {ready&&!flat&&!!pendingCount&&<Link href="/projects/pending" className="workbench-pending-entry">
   <FolderInput size={19} aria-hidden="true"/><strong>待整理</strong><span>{pendingCount} 个活动</span><ChevronRight size={17} aria-hidden="true"/>
  </Link>}
  {phone&&<div className="phone-segments" role="group" aria-label="项目分组">
    {groups.map((group,i)=><button type="button" key={group.name} aria-pressed={selected===i}
     onClick={()=>setGroupIndex(i)}>{group.name}<small>{group.rows.length}</small></button>)}
  </div>}
  {groups.map((group,index)=>(!phone||selected===index)&&<section className="project-group" key={group.name}>{!phone&&<h3>{group.name}<small>{group.rows.length}</small></h3>}{cards(group.rows,index)}</section>)}
  {flat&&standaloneProjects.length>0&&<details className="panel" data-motion-fold><summary>项目资料与未安排活动的项目</summary><div className="list">{standaloneProjects.map(p=><Link key={p.id} className="list-row" href={`/projects/${p.id}`}>{p.name}<ArrowRight size={16}/></Link>)}</div></details>}
  {showPanel&&<Overlay title={dialogTitle} open={open} header={preset!==null&&preset!=='__share'&&!editing?<div className="project-start-heading"><button type="button" className="btn btn-quiet btn-small" disabled={busy} onClick={goBack}><ArrowLeft size={15}/>返回</button><h2>{dialogTitle}</h2></div>:undefined} close={()=>{if(!busy)setOpen(false);}} className="project-start-dialog">
  {choosing?<div className="project-start-choices" data-motion-step={stepMotion}>
   <Region name="workbench.create" items={{
   blank:<button type="button" className="project-start-blank" onClick={()=>{setDraft({...draft,name:'',event_name:''});advance('');}}>
    <FolderPlus size={21} aria-hidden="true"/><span><strong>空白项目</strong><small>{single?'从一个空白活动开始':'自行添加活动和任务'}</small></span><ChevronRight size={16} aria-hidden="true"/>
   </button>,
   template:ready&&flags.project_templates&&<button type="button" className="project-start-blank" onClick={()=>advance('__templates')}>
    <LayoutTemplate size={21} aria-hidden="true"/><span><strong>项目模板</strong><small>{single?'从项目模板中选择活动':'使用已有的活动与任务结构'}</small></span><ChevronRight size={16} aria-hidden="true"/>
   </button>,
   shared:managed&&actor?.role==='admin'&&<button type="button" className="project-start-blank" onClick={()=>advance('__share')}>
    <Link2 size={21} aria-hidden="true"/><span><strong>获取别的组织的项目</strong><small>使用分享码或链接</small></span><ChevronRight size={16} aria-hidden="true"/>
   </button>,
  }}/>
  </div>:choosingTemplate?<section className="project-start-presets project-start-choices" data-motion-step={stepMotion}>
    {templateState==='failed'?<p role="alert" className="muted">暂时无法加载模板。<button type="button" className="btn btn-quiet btn-small" onClick={()=>void loadTemplates()}>重试</button></p>:
     templateState!=='ready'?<p className="muted" role="status">正在加载模板…</p>:
     availableTemplates.length===0?<p className="muted">暂无可用模板</p>:
     <div className="project-start-grid">{availableTemplates.map(item=><button key={item.id} type="button" className="project-start-preset" onClick={()=>{
      const event=item.events.length===1?item.events[0]:undefined;
      advance(item.id);setTemplateEvent('');
      setDraft({...draft,name:single?event?.name||'':item.name,event_name:event?.name||'',event_type:event?.event_type||'offline_activity'});
     }}>
      <span className="project-start-name"><FolderPlus size={18} aria-hidden="true"/><strong>{item.name}</strong><ChevronRight size={15} aria-hidden="true"/></span>
      <span className="project-start-stages">{item.events.map(event=>event.name).join(' → ')}</span>
     </button>)}</div>}
   </section>:preset==='__share'?<RedeemShare onRedeemed={()=>{setOpen(false);void loadShared();}} goBack={goBack}/>:<form onSubmit={save} className="form-stack" data-motion-step={stepMotion}>
   {!editing&&<div className="project-start-selection"><strong>{chosenTemplate?.name||'空白项目'}</strong></div>}
   {chosenTemplate&&chosenTemplate.events.length>1&&<label>活动模板<select value={templateEvent} required={single} onChange={e=>selectActivity(e.target.value)}>
    <option value="">{single?'请选择活动':'使用模板中的全部活动'}</option>{chosenTemplate.events.map(event=><option key={event.id} value={event.id}>{event.name} · {event.task_count} 项任务</option>)}</select></label>}
   <div className={single?'project-term-fields':undefined}><label>{single?'名称':'项目名称'}<input autoFocus={!editing&&!chosenTemplate} value={single?draft.name:existingGroup?.name??draft.name} readOnly={!single&&!!existingGroup} required maxLength={120} onChange={e=>setDraft({...draft,name:e.target.value})}/></label>
   {single&&<label>活动类型<select value={draft.event_type} onChange={e=>setDraft({...draft,event_type:e.target.value})}>{activityTypes.map(type=><option key={type.value} value={type.value}>{type.label}</option>)}</select></label>}</div>
   {createsActivity&&!single&&<div className="project-term-fields"><label>活动名称<input value={draft.event_name} maxLength={120} placeholder="默认使用项目名称" onChange={e=>setDraft({...draft,event_name:e.target.value})}/></label><label>活动类型<select value={draft.event_type} onChange={e=>setDraft({...draft,event_type:e.target.value})}>{activityTypes.map(type=><option key={type.value} value={type.value}>{type.label}</option>)}</select></label></div>}
   {createsActivity&&<label>日期<input type="date" value={draft.event_date} onChange={e=>setDraft({...draft,event_date:e.target.value})}/></label>}
   <div className="project-term-fields"><label>学期年份<input type="number" min={1900} max={2199} step={1} required value={draft.semester_year} onChange={e=>setDraft({...draft,semester_year:e.target.value})}/></label><label>学期<select value={draft.semester_season} onChange={e=>setDraft({...draft,semester_season:e.target.value})}><option value="spring">春季学期</option><option value="autumn">秋季学期</option></select></label></div>
   {existingGroup?<p className="muted">活动会加入同学期的「{existingGroup.name}」，沿用该项目的部门与设置。</p>:<>
   {!single&&<label>项目是否结束<select value={draft.completion_override===true?'ended':draft.completion_override===false?'ongoing':'auto'} onChange={e=>setDraft({...draft,completion_override:e.target.value==='auto'?null:e.target.value==='ended'})}><option value="auto">按学期自动判断</option><option value="ongoing">进行中（手动设置）</option><option value="ended">已结束（手动设置）</option></select></label>}
   <div className="project-department-fields"><label>负责部门（{semesterLabel(draft)}）<select value={draft.owner_org_unit||''} onChange={e=>setDraft({...draft,owner_org_unit:e.target.value})}><option value="">未指定</option>{!DEPARTMENTS.includes(draft.owner_org_unit as any)&&draft.owner_org_unit&&<option value={draft.owner_org_unit}>{draft.owner_org_unit}</option>}{DEPARTMENTS.map(d=><option value={d} key={d}>{d}</option>)}</select></label>
   <fieldset className="project-department-options"><legend>关联部门（可多选）</legend><div>{[...new Set([...DEPARTMENTS,...selectedDepartments()])].map(d=><label className="check-inline" key={d}><input type="checkbox" checked={selectedDepartments().includes(d)} onChange={e=>setDraft({...draft,departments:(e.target.checked?[...selectedDepartments(),d]:selectedDepartments().filter(x=>x!==d)).join('、')})}/>{d}</label>)}</div></fieldset></div>
   </>}
   <button className="btn btn-primary" disabled={busy||!!chosenTemplate&&!selectedEvent&&(single||!!existingGroup)}>{busy?'保存中…':editing?'保存':createsActivity?'创建活动':'创建项目'}</button>{error&&<p className="error-box" role="alert">{error}</p>}
  </form>}</Overlay>}
 </Shell>;
}

function activityHint(activity:Pick<ActivityCard,'time_spec'>|SharedEvent){
 const date=activity.time_spec?.date;
 return date?.value?`${date.value}${date.certainty==='tentative'?'（暂定）':''}`:'日期待定';
}
