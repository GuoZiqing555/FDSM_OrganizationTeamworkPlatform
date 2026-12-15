'use client';
import {FilterToggle} from '@/components/phone/controls';
import Link from '@/lib/tenant-navigation';
import {useEffect,useMemo,useState} from 'react';
import {Search,SlidersHorizontal} from 'lucide-react';
import {api} from '@/lib/api';
import {Shell,Empty} from '@/components/shell';
import {useDepartmentOptions} from '@/lib/use-departments';
import {currentSemester,semesterKey,semesterLabel} from '@/lib/semesters';
import {Pagination,useLocalPagination} from './pagination';
import {LibraryTabs} from './library-tabs';
import {useFeatures} from '@/lib/features';
import {activityTitle,useWorkspaceActivities} from '@/lib/use-workspace-activities';
import {FEATURE_TAGS} from '@/lib/identities';

export const PEOPLE_TAGS=FEATURE_TAGS;
export function DirectoryView({volunteersOnly=false}:{volunteersOnly?:boolean}){
 const {ready,flags}=useFeatures(),flat=flags.workspace_mode==='two_level';
 const {data:workspace}=useWorkspaceActivities(ready&&flat);
 const [event,setEvent]=useState('');
 const [people,setPeople]=useState<any[]>([]),[projects,setProjects]=useState<any[]>([]),[semesters,setSemesters]=useState<any[]>([]);
 const [identity,setIdentity]=useState(''),[revision,setRevision]=useState(0);
 useEffect(()=>{const refresh=()=>setRevision(n=>n+1);window.addEventListener('focus',refresh);return()=>window.removeEventListener('focus',refresh);},[]);
 const [semester,setSemester]=useState(volunteersOnly?'':semesterKey(currentSemester())),[department,setDepartment]=useState(''),[tag,setTag]=useState(volunteersOnly?'志愿者':''),[project,setProject]=useState(''),[search,setSearch]=useState(''),[error,setError]=useState('');
 const [year,season]=semester.split('-');
 const departments=useDepartmentOptions(year?{semester_year:Number(year),semester_season:season}:undefined);
 const DEPARTMENTS=departments.map(row=>row.name),positions=[...new Set(['系统管理员','观察员',...departments.flatMap(row=>row.positions||[])])];
 useEffect(()=>{api<any[]>('projects').then(setProjects).catch(()=>{});api<any[]>('directory').then(rows=>{const current=currentSemester();const terms=new Map<string,any>([[semesterKey(current),current]]);rows.forEach(r=>(r.appointments||[]).forEach((a:any)=>terms.set(a.semester_year+'-'+a.semester_season,a)));setSemesters(Array.from(terms.values()).sort((a,b)=>b.semester_year-a.semester_year||a.semester_season.localeCompare(b.semester_season)));}).catch(e=>setError(e.message));},[volunteersOnly]);
 useEffect(()=>{let alive=true;const timer=window.setTimeout(()=>{const qs=new URLSearchParams();if(semester){const parts=semester.split('-');qs.set('semester_year',parts[0]);qs.set('semester_season',parts[1]);}if(identity)qs.set('identity',identity);if(!volunteersOnly&&!tag)qs.set('hide_volunteer_only','true');if(department)qs.set('department',department);if(volunteersOnly||tag)qs.set('tag',volunteersOnly?'志愿者':tag);if(ready&&!flat&&project)qs.set('project',project);if(ready&&flat&&event)qs.set('event',event);if(search)qs.set('search',search);api<any[]>('directory?'+qs).then(rows=>{if(alive)setPeople(rows);}).catch(e=>{if(alive)setError(e.message);});},120);return()=>{alive=false;window.clearTimeout(timer);};},[semester,department,tag,project,event,flat,ready,search,volunteersOnly,identity,revision]);
 const pageSize=volunteersOnly?25:24;
 const paging=useLocalPagination(people,JSON.stringify([semester,department,tag,project,event,flat,ready,search,volunteersOnly,identity]),pageSize);
 const projectOptions=useMemo(()=>projects,[projects]);
 return <Shell title={volunteersOnly?'志愿者库':'人员'}>
  {volunteersOnly&&<LibraryTabs/>}
  <section className="panel directory-filters"><div className="panel-head"><div><div className="eyebrow">FILTERS</div><h3>筛选人员</h3>{volunteersOnly&&<p className="muted">显示所有志愿者，可按学期筛选。</p>}</div><SlidersHorizontal size={18}/></div><div className="filter-grid" data-filter-panel><FilterToggle values={[semester,department,project,event,identity,!volunteersOnly&&tag]}/><label>学期<select value={semester} onChange={e=>setSemester(e.target.value)}><option value="">全部学期</option>{semesters.map(s=><option value={s.semester_year+'-'+s.semester_season} key={s.semester_year+'-'+s.semester_season}>{semesterLabel(s)}</option>)}</select></label><label>部门<select value={department} onChange={e=>setDepartment(e.target.value)}><option value="">全部部门</option>{DEPARTMENTS.map(d=><option key={d}>{d}</option>)}</select></label>{ready&&flat&&<label>所属活动<select value={event} onChange={e=>setEvent(e.target.value)}><option value="">全部活动</option>{workspace?.activities.map(activity=><option key={activity.id} value={activity.id}>{activityTitle(activity.project_name,activity.name)}</option>)}</select></label>}{ready&&!flat&&<label>所属项目<select value={project} onChange={e=>setProject(e.target.value)}><option value="">全部项目</option>{projectOptions.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}<label>身份<select value={identity} onChange={e=>setIdentity(e.target.value)}><option value="">全部身份</option>{positions.map(i=><option key={i}>{i}</option>)}</select></label><label>标签<select disabled={volunteersOnly} value={tag} onChange={e=>setTag(e.target.value)}><option value="">全部标签</option>{PEOPLE_TAGS.map(t=><option key={t}>{t}</option>)}</select></label><label className="search-field">搜索<input value={search} onChange={e=>setSearch(e.target.value)} placeholder="姓名"/><Search size={16}/></label></div></section>
  {error&&<div className="error-box">{error}</div>}
  {people.length?<div className="people-list">{paging.items.map(person=><Link className="person-row panel" href={'/directory/'+(person.person_id||person.id)} key={person.person_id||person.id}><span className="person-row-main"><strong>{person.display_name}</strong><small>{person.org_unit||'暂无当前部门'}</small></span></Link>)}</div>:<Empty title="没有符合条件的人员">调整上方筛选条件。</Empty>}
 <Pagination page={paging.page} onChange={paging.setPage} total={paging.total} pageSize={pageSize}/></Shell>;
}

