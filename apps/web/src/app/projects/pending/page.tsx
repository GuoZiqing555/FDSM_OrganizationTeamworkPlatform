'use client';

import Link from '@/lib/tenant-navigation';
import {useCallback,useEffect,useState} from 'react';
import {ArrowRight,FolderInput} from 'lucide-react';
import {Shell,Empty} from '@/components/shell';
import {Overlay} from '@/components/workspace-ui';
import {Pagination,useLocalPagination} from '@/components/pagination';
import {api,post} from '@/lib/api';
import {useActor} from '@/lib/use-actor';
import {semesterKey,semesterLabel} from '@/lib/semesters';

type Term={semester_year:number;semester_season:'spring'|'autumn'};
type Activity=Term&{id:string;version:number;project_id:string;project_name:string;canonical_name:string|null;activity_date:string|null;owner_org_unit:string|null};
type Project=Term&{id:string;name:string;owner_org_unit:string|null};
type Queue={available:boolean;total:number;items:Activity[];projects:Project[]};
type Receipt={project_id:string;project_name:string;event_ids:string[]};

export default function PendingActivities(){
 const actor=useActor();
 const write=!!actor&&!['guest','leader'].includes(actor.role);
 const [queue,setQueue]=useState<Queue>(),[error,setError]=useState(''),[loading,setLoading]=useState(true);
 const [term,setTerm]=useState(''),[search,setSearch]=useState('');
 const [selected,setSelected]=useState<Set<string>>(()=>new Set());
 const [open,setOpen]=useState(false),[destination,setDestination]=useState(''),[busy,setBusy]=useState(false);
 const [dialogError,setDialogError]=useState(''),[receipt,setReceipt]=useState<Receipt>();
 const load=useCallback(async(signal?:AbortSignal)=>{
  setLoading(true);setError('');
  try{
   const result=await api<Queue>('workspace/pending-activities',{signal});
   if(signal?.aborted)return;
   setQueue(result);
   const ids=new Set(result.items.map(item=>item.id));
   setSelected(previous=>new Set([...previous].filter(id=>ids.has(id))));
  }catch(e){if(!signal?.aborted)setError((e as Error).message);}
  finally{if(!signal?.aborted)setLoading(false);}
 },[]);
 useEffect(()=>{
  const controller=new AbortController();
  void load(controller.signal);
  return()=>controller.abort();
 },[load]);
 const items=queue?.items||[];
 const terms=[...new Map(items.map(item=>[semesterKey(item),item])).values()];
 const needle=search.trim().toLocaleLowerCase();
 const filtered=items.filter(item=>(!term||semesterKey(item)===term)&&`${item.canonical_name||''} ${item.project_name}`.toLocaleLowerCase().includes(needle));
 const paging=useLocalPagination(filtered,term+'|'+search,25);
 const allSelected=filtered.length>0&&filtered.every(item=>selected.has(item.id));
 const chosen=queue?.projects.find(project=>project.id===destination);
 const destinationGroups=[...new Set(queue?.projects.map(semesterKey)||[])];
 const setChecked=(ids:string[],checked:boolean)=>setSelected(previous=>{
  const next=new Set(previous);
  for(const id of ids){if(checked)next.add(id);else next.delete(id);}
  return next;
 });
 const begin=()=>{setDestination('');setDialogError('');setOpen(true);};
 const assign=async(event:React.FormEvent)=>{
  event.preventDefault();
  if(!destination||!selected.size||busy)return;
  setBusy(true);setDialogError('');setReceipt(undefined);
  try{
   const result=await post<Receipt>('workspace/pending-activities/assign',{
    project_id:destination,events:items.filter(item=>selected.has(item.id)).map(({id,version})=>({id,version})),
   });
   setReceipt(result);setSelected(new Set());setOpen(false);await load();
  }catch(e){setDialogError((e as Error).message);await load();}
  finally{setBusy(false);}
 };
 return <Shell title="待整理">
  {receipt&&<div className="pending-receipt" role="status" data-motion-entry="receipt">
   <span>已将 {receipt.event_ids.length} 个活动归入「{receipt.project_name}」</span>
   <Link href={`/projects/${receipt.project_id}`}>查看项目 <ArrowRight size={14}/></Link>
  </div>}
  {error?<div className="error-box" role="alert">{error} <button className="btn btn-quiet btn-small" onClick={()=>void load()}>重试</button></div>:
   loading&&!queue?<Empty title="正在读取待整理活动…"/>:
   !queue?.available?<Empty title="待整理在三级模式下开放"/>:<>
    {items.length>0&&<div className="project-filters">
     <label>学期<select value={term} onChange={e=>setTerm(e.target.value)}><option value="">所有学期</option>
      {terms.map(item=><option key={semesterKey(item)} value={semesterKey(item)}>{semesterLabel(item)}</option>)}
     </select></label>
     <label className="project-search">活动名称<input type="search" placeholder="搜索活动或原项目" value={search} onChange={e=>setSearch(e.target.value)}/></label>
    </div>}
    {items.length>0&&<section className="pending-activity-list" aria-label="待整理活动">
     <header className="pending-list-toolbar">
      {write&&<label><input type="checkbox" checked={allSelected} disabled={loading||!filtered.length}
       ref={el=>{if(el)el.indeterminate=!allSelected&&filtered.some(item=>selected.has(item.id));}}
       onChange={e=>setChecked(filtered.map(item=>item.id),e.target.checked)}/> 全选筛选结果</label>}
      <span aria-live="polite">{selected.size?`已选 ${selected.size} 个活动`:`${filtered.length} 个活动`}</span>
      {write&&<button className="btn btn-primary btn-small" disabled={!selected.size||loading||busy} onClick={begin}><FolderInput size={15}/>归入项目</button>}
     </header>
     <ul>
      {paging.items.map(item=><li key={item.id} className="pending-activity-row">
       {write&&<input type="checkbox" aria-label={`选择 ${item.canonical_name||'名称待定'}`} checked={selected.has(item.id)}
        onChange={e=>setChecked([item.id],e.target.checked)}/>}
       <div className="pending-activity-name">
        <Link href={`/events/${item.id}`}>{item.canonical_name||'名称待定'}</Link>
        {item.project_name!==item.canonical_name&&<span>{item.project_name}</span>}
       </div>
       <span>{semesterLabel(item)}{item.owner_org_unit&&<small>{item.owner_org_unit}</small>}</span>
       <time dateTime={item.activity_date||undefined}>{item.activity_date?.replace(/-/g,'.')||'日期待定'}</time>
      </li>)}
     </ul>
     {!filtered.length&&<Empty title="没有符合条件的活动"/>}
    </section>}
    {!items.length&&<Empty title="暂无待整理活动"/>}
    {paging.total>paging.pageSize&&<Pagination page={paging.page} onChange={paging.setPage} total={paging.total} pageSize={paging.pageSize} disabled={loading||busy}/>}
   </>}
  {open&&<Overlay title="归入项目" close={()=>{if(!busy)setOpen(false);}} className="pending-assign-dialog">
   <form className="stack" onSubmit={assign}>
    <label>目标项目<select value={destination} required disabled={busy} onChange={e=>setDestination(e.target.value)}>
     <option value="">请选择现有项目</option>
     {destinationGroups.map(key=>{
      const projects=queue!.projects.filter(project=>semesterKey(project)===key);
      return <optgroup key={key} label={semesterLabel(projects[0])}>{projects.map(project=><option value={project.id} key={project.id}>
       {project.name}{project.owner_org_unit?` · ${project.owner_org_unit}`:''}
      </option>)}</optgroup>;
     })}
    </select></label>
    {chosen&&<p className="muted">选中的活动将归入「{chosen.name}」，使用该项目的学期和部门设置。</p>}
    {dialogError&&<p className="error-box" role="alert">{dialogError}</p>}
    <div className="pending-dialog-actions"><button type="button" className="btn btn-quiet" disabled={busy} onClick={()=>setOpen(false)}>取消</button>
     <button type="submit" className="btn btn-primary" disabled={!chosen||!selected.size||busy}>{busy?'正在归入…':`归入 ${selected.size} 个活动`}</button>
    </div>
   </form>
  </Overlay>}
 </Shell>;
}
