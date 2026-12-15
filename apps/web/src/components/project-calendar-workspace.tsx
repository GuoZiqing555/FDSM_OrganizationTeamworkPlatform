'use client';
import {api} from '@/lib/api';
import {useEffect,useState} from 'react';
import {Shell,Empty} from '@/components/shell';
import {ProjectHeader} from '@/components/project-header';
import {MonthCalendar} from '@/components/month-calendar';
import {useSharedWorkspace} from '@/lib/shared-workspace';

export function ProjectCalendarWorkspace({id}:{id:string}){

 const shared=useSharedWorkspace(),[data,setData]=useState<any>(null),[error,setError]=useState(''),[person,setPerson]=useState('');
 useEffect(()=>{let live=true;(shared?shared.timeline():api('projects/'+id+'/timeline')).then(d=>{if(live)setData(d);}).catch(e=>{if(live)setError(e.message);});return()=>{live=false;};},[id,shared]);
 const include=(i:any)=>i.type==='event'||!person||i.assignee_ids.includes(person);
 return <Shell title="项目时间线" header="project">{error&&<p className="error-box">{error}</p>}{!data?<Empty title={error?'无法打开时间线':'正在加载时间线…'}/>:<>
  <ProjectHeader project={data.project} page="时间线" onRenamed={project=>setData({...data,project})}/>
  <div className="project-view-toolbar"><h2>时间线</h2>{!shared&&<label>任务负责人<select value={person} onChange={e=>setPerson(e.target.value)}><option value="">所有人</option>{data.people.map((p:any)=><option key={p.id} value={p.id}>{p.display_name}</option>)}</select></label>}</div>
  <MonthCalendar calendar={{dated:data.dated.filter(include),pending:data.pending.filter(include)}} hrefFor={shared?(item:any)=>shared.href(item.type==='event'?{event:item.id}:{event:item.event_id,task:item.id}):undefined}/>
 </>}</Shell>;
}
