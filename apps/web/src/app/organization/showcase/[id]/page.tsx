'use client';
import {Region} from '@/components/region';
import {tenantPath} from '@/lib/tenant-path';

import {useParams,useRouter} from '@/lib/tenant-navigation';
import {useEffect,useRef,useState} from 'react';
import {ArrowUpRight,Copy,Eye,Globe} from 'lucide-react';
import {Empty,Shell} from '@/components/shell';
import {Overlay} from '@/components/workspace-ui';
import {OrganizationShowcaseView} from '@/components/organization-showcase-view';
import {api,patch,post} from '@/lib/api';
import {useActor} from '@/lib/use-actor';
import {useFeatures} from '@/lib/features';
import {organizationCan} from '@/lib/organization-permissions';
import {activityTitle} from '@/lib/use-workspace-activities';
import {showcaseAPI,showcaseMaterialsUpdated,showcasePage,type ShowcaseContent,type ShowcaseDraft,type ShowcaseEditorState,type ShowcaseSummary} from '@/lib/organization-showcase';

type ScopeOptions=Pick<ShowcaseEditorState,'departments'|'events'>;

export default function ShowcaseEditor(){
 const {id}=useParams<{id:string}>(),router=useRouter(),actor=useActor(),{ready,flags}=useFeatures();
 const available=ready&&flags.showcase&&organizationCan(actor,'showcase_manage',['admin']);
 const [state,setState]=useState<ShowcaseEditorState>(),[draft,setDraft]=useState<ShowcaseDraft>();
 const [choices,setChoices]=useState<ScopeOptions>({departments:[],events:[]});
 const [preview,setPreview]=useState<ShowcaseContent>(),[operation,setOperation]=useState('');
 const [error,setError]=useState(''),[notice,setNotice]=useState(''),[retry,setRetry]=useState(0);
 const [search,setSearch]=useState(''),[department,setDepartment]=useState(''),[origin,setOrigin]=useState('');
 const linkField=useRef<HTMLInputElement>(null);
 const busy=!!operation;
 const initialized=!!state;

 useEffect(()=>{
  if(!available)return;
  const controller=new AbortController();
  setOrigin(location.origin);setError('');
  void api<ShowcaseEditorState>(`${showcaseAPI}/${id}`,{signal:controller.signal}).then(data=>{
   if(!controller.signal.aborted){setState(data);setDraft(data.draft);setChoices({departments:data.departments,events:data.events});}
  }).catch(problem=>{if(!controller.signal.aborted)setError(problem.message);});
  return()=>controller.abort();
 },[available,id,retry]);

 useEffect(()=>{
  if(!available||!initialized)return;
  let pending:AbortController|undefined;
  const refresh=()=>{
   if(document.hidden||pending)return;
   const controller=new AbortController();
   pending=controller;
   void api<ScopeOptions>(showcaseAPI+'/options',{signal:controller.signal}).then(result=>{
    if(!controller.signal.aborted)setChoices(result);
   }).catch(()=>{}).finally(()=>{if(pending===controller)pending=undefined;});
  };
  const interval=window.setInterval(refresh,6000);
  window.addEventListener('focus',refresh);
  window.addEventListener(showcaseMaterialsUpdated,refresh);
  document.addEventListener('visibilitychange',refresh);
  return()=>{
   pending?.abort();
   window.clearInterval(interval);
   window.removeEventListener('focus',refresh);
   window.removeEventListener(showcaseMaterialsUpdated,refresh);
   document.removeEventListener('visibilitychange',refresh);
  };
 },[available,initialized,id]);

 function change(fields:Partial<ShowcaseDraft>){
  setNotice('');setDraft(current=>current?{...current,...fields}:current);
 }
 function toggle(kind:'department'|'event',key:string){
  if(!draft)return;
  const list=kind==='department'?'department_ids':'event_ids';
  change({[list]:draft[list].includes(key)?draft[list].filter(id=>id!==key):[...draft[list],key]});
 }
 function submittedDraft(draft:ShowcaseDraft){
  return {...draft,department_intros:Object.fromEntries(Object.entries(draft.department_intros).filter(([id])=>draft.department_ids.includes(id))),
   event_intros:Object.fromEntries(Object.entries(draft.event_intros).filter(([id])=>draft.event_ids.includes(id)))};
 }
 async function openPreview(){
  if(!draft||busy)return;
  setOperation('preview');setError('');
  try{setPreview(await post<ShowcaseContent>(showcaseAPI+'/preview',{draft:submittedDraft(draft)}));}
  catch(problem){setError((problem as Error).message);}finally{setOperation('');}
 }
 async function save(action:'save'|'publish'|'unpublish'|'delete'){
  if(!state||!draft||busy)return;
  if(action==='delete'&&(!state.id||!window.confirm(`删除「${state.draft.title}」？删除后将无法恢复，公开链接会立即失效。`)))return;
  setOperation(action);setError('');setNotice('');
  try{
   const body={action,expected_revision:state.revision,draft:submittedDraft(draft)};
   const result=state.id?await patch<ShowcaseSummary>(`${showcaseAPI}/${state.id}`,body):await post<ShowcaseSummary>(showcaseAPI,body);
   if(action==='delete'){router.replace(showcasePage);return;}
   setState({...state,draft:action==='unpublish'?state.draft:submittedDraft(draft),id:result.id,revision:result.revision,published:result.published,preview_update_needed:action==='publish'?false:state.preview_update_needed});
   if(id==='new')router.replace(`${showcasePage}/${result.id}`);
   setNotice(action==='save'?'草稿已保存':action==='publish'?'海报已发布':'已停止公开访问');
  }catch(problem){setError((problem as Error).message);}finally{setOperation('');}
 }

 const published=state?.published,link=published?origin+published.path:'';
 const events=choices.events.filter(item=>item.has_material);
 const selectedDepartments=choices.departments.filter(item=>draft?.department_ids.includes(item.id));
 const selectedEvents=events.filter(item=>draft?.event_ids.includes(item.id));
 const eventDepartments=[...new Set(events.flatMap(item=>item.department?[item.department]:[]))].sort((a,b)=>a.localeCompare(b,'zh-CN'));
 const departmentFilter=eventDepartments.includes(department)?department:'';
 const visibleEvents=events.filter(item=>(!departmentFilter||item.department===departmentFilter)&&
  `${item.project_name} ${item.name} ${item.department||''}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));
 const missingScope=!!(state&&draft&&(selectedDepartments.length!==draft.department_ids.length||selectedEvents.length!==draft.event_ids.length));
 return <Shell title={id==='new'?'新建电子海报':'编辑电子海报'} action={available&&draft&&<Region name="showcase.actions" items={{
    remove:state?.id&&<button type="button" className="btn btn-quiet danger-text" disabled={busy} onClick={()=>void save('delete')}>删除</button>,
    save:<button type="button" className="btn btn-quiet" disabled={busy} onClick={()=>void save('save')}>{operation==='save'?'保存中…':'保存草稿'}</button>,
    preview:<button type="button" className="btn btn-secondary" disabled={busy||missingScope} onClick={()=>void openPreview()}><Eye size={16}/>{operation==='preview'?'正在生成宣传图…':'预览'}</button>,
    publish:<button type="button" className="btn btn-primary" disabled={busy||missingScope} onClick={()=>void save('publish')}><Globe size={16}/>{operation==='publish'?'正在生成并发布…':published?'发布更新':'发布'}</button>,
   }}/>}>
  {!available?<Empty title={ready&&actor?'组织宣传页不可用':'正在加载…'}/>:<>
   {notice&&<p className="showcase-editor-notice" role="status">{notice}</p>}
   {state?.preview_update_needed&&published&&<p className="showcase-editor-notice">重新发布这张海报后，公开页会显示重新生成的宣传图。</p>}
   {error&&<p className="error-box" role="alert">{error} {!state&&<button type="button" className="btn btn-quiet btn-small" onClick={()=>setRetry(i=>i+1)}>重试</button>}</p>}
   {!draft||!state?!error&&<Empty title="正在读取海报…"/>:<>
    {published&&<section className="showcase-link poster-library-sheet" aria-label="访问链接">
     <label>访问链接<input value={link} ref={linkField} readOnly onFocus={event=>event.currentTarget.select()}/></label>
     <button type="button" className="btn btn-quiet" onClick={async()=>{
      try{await navigator.clipboard.writeText(link);setNotice('链接已复制');}
      catch{linkField.current?.focus();linkField.current?.select();}
     }}><Copy size={15}/>复制链接</button>
     <a className="btn btn-quiet" href={tenantPath(published.path)} target="_blank" rel="noopener noreferrer">打开<ArrowUpRight size={15}/></a>
     <button type="button" className="btn btn-quiet danger-text" disabled={busy} onClick={()=>void save('unpublish')}>停止访问</button>
    </section>}
    <div className="showcase-editor">
     <section className="showcase-settings poster-library-sheet" aria-label="海报文案">
      <h2>海报文案</h2>
      <label>标题<input value={draft.title} maxLength={100} onChange={event=>change({title:event.target.value})}/></label>
      <label>组织介绍<textarea value={draft.description} maxLength={1200} rows={4} onChange={event=>change({description:event.target.value})}/></label>
      {!!selectedDepartments.length&&<div className="poster-intros">
       <h3>部门介绍</h3>
       {selectedDepartments.map(item=><details key={item.id}>
        <summary>{item.name}</summary>
        <textarea aria-label={item.name+'介绍'} placeholder={`介绍${item.name}的职责或特色`} rows={3} maxLength={1200}
         value={draft.department_intros[item.id]||''} onChange={event=>change({department_intros:{...draft.department_intros,[item.id]:event.target.value}})}/>
       </details>)}
      </div>}
      {!!selectedEvents.length&&<div className="poster-intros">
       <h3>特色活动介绍</h3>
       {selectedEvents.map(item=><details key={item.id}>
        <summary>{activityTitle(item.project_name,item.name)}</summary>
        <textarea aria-label={item.name+'介绍'} placeholder="介绍这场活动" rows={3} maxLength={1200}
         value={draft.event_intros[item.id]||''} onChange={event=>change({event_intros:{...draft.event_intros,[item.id]:event.target.value}})}/>
       </details>)}
      </div>}
     </section>
     <section className="showcase-settings poster-library-sheet" aria-label="展示范围">
      <h2>展示范围</h2>
      {missingScope&&<p className="error-box" role="alert">部分已选部门或活动暂不可展示。 <button type="button" className="btn btn-quiet btn-small" onClick={()=>change({department_ids:selectedDepartments.map(item=>item.id),event_ids:selectedEvents.map(item=>item.id)})}>移出不可用项</button></p>}
      <fieldset className="showcase-department-picker"><legend>部门</legend>
       <div>{choices.departments.map(item=><label key={item.id}><input type="checkbox" checked={draft.department_ids.includes(item.id)} onChange={()=>toggle('department',item.id)}/>{item.name}</label>)}</div>
      </fieldset>
      <div className="showcase-picker-label"><h3>特色活动</h3><span>已选 {selectedEvents.length}</span></div>
      <div className="showcase-activity-filters">
       <input type="search" value={search} aria-label="搜索活动" placeholder="搜索活动名称" onChange={event=>setSearch(event.target.value)}/>
       {eventDepartments.length>0&&<select aria-label="按负责部门筛选" value={departmentFilter} onChange={event=>setDepartment(event.target.value)}>
        <option value="">所有部门</option>{eventDepartments.map(name=><option key={name}>{name}</option>)}
       </select>}
      </div>
      <div className="showcase-select-list" aria-label="可选活动">
       {visibleEvents.length?visibleEvents.map(item=>{
        const checked=draft.event_ids.includes(item.id);
        return <label key={item.id} className="showcase-choice">
         <input type="checkbox" checked={checked} onChange={()=>toggle('event',item.id)}/>
         <span><strong>{activityTitle(item.project_name,item.name)}</strong><small>{[item.date,item.department].filter(Boolean).join(' · ')}</small></span>
        </label>;
       }):<p className="muted">{events.length?'未找到匹配的活动':'暂无可展示的活动'}</p>}
      </div>
     </section>
    </div>
    {preview&&<Overlay title="宣传页预览" close={()=>setPreview(undefined)} wide className="showcase-preview">
     <OrganizationShowcaseView content={preview} authenticated/>
    </Overlay>}
   </>}
  </>}
 </Shell>;
}
