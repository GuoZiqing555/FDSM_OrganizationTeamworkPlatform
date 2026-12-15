'use client';
import {tenantFetch,tenantLocalStorage} from '@/lib/tenant-path';

import {useEffect,useState} from 'react';
import {useFeatures} from '@/lib/features';
import {activityTitle} from '@/lib/use-workspace-activities';
import {roleIdentity} from '@/lib/identities';
import {useWorkspaceRequests} from '@/lib/workspace-requests';

export async function downloadFile(path:string,name:string){const response=await tenantFetch(`/api/${path}`,{headers:tenantLocalStorage.getItem('org_token')?{Authorization:`Bearer ${tenantLocalStorage.getItem('org_token')}`}:{ }});if(!response.ok)throw Error('下载失败，请刷新后重试');const url=URL.createObjectURL(await response.blob());const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
export function PersonPicker({people,value,onChange,disabled=false}:{people:any[];value:string[];onChange:(ids:string[])=>void;disabled?:boolean}){
 const [search,setSearch]=useState(''),[tags,setTags]=useState<string[]>([]);const options=[...new Set(people.flatMap(p=>[p.org_unit,...(p.tags||[])].filter(Boolean)))];
 const visible=people.filter(p=>(!search||`${p.display_name} ${p.username}`.includes(search))&&tags.every(t=>p.org_unit===t||p.tags.includes(t)));
 return <details className="person-picker"><summary>负责人：{value.map(id=>people.find(p=>p.id===id)?.display_name||'已关联账号').join('、')||'未关联'}{!disabled&&' · 选择人员'}</summary><fieldset disabled={disabled}><input aria-label="搜索人员" value={search} onChange={e=>setSearch(e.target.value)} placeholder="搜索姓名或账号"/><div className="filter-tags">{options.map(t=><label className="check-inline" key={t}><input type="checkbox" checked={tags.includes(t)} onChange={e=>setTags(e.target.checked?[...tags,t]:tags.filter(x=>x!==t))}/>{t}</label>)}</div><div className="picker-options">{visible.map(p=><label key={p.id} className="check-inline"><input type="checkbox" checked={value.includes(p.id)} onChange={e=>onChange(e.target.checked?[...value,p.id]:value.filter(x=>x!==p.id))}/>{p.display_name}<small>{[p.org_unit||p.identity||roleIdentity(p.role),p.username].filter(Boolean).join(' · ')}</small></label>)}</div></fieldset></details>;
}
export function FilePicker({value,onChange}:{value:string[];onChange:(ids:string[])=>void}){
 const requests=useWorkspaceRequests();
 const {ready,flags}=useFeatures(),flat=flags.workspace_mode==='two_level';
 const [files,setFiles]=useState<any[]>([]),[search,setSearch]=useState(''),[project,setProject]=useState(''),[event,setEvent]=useState(''),[task,setTask]=useState(''),[error,setError]=useState('');
 useEffect(()=>{let active=true;requests.api<any[]>('file-picker').then(rows=>{if(active)setFiles(rows);}).catch(e=>{if(active)setError(e.message);});return()=>{active=false;};},[requests]);
 const paths=files.flatMap(f=>f.paths);const unique=(rows:any[],id:string,name:string)=>[...new Map(rows.filter(p=>p[id]).map(p=>[p[id],{id:p[id],name:p[name]}])).values()];
 const matchScope=(p:any)=>!ready||(flat?!event||p.event_id===event:!project||p.project_id===project);
 const scopedPaths=paths.filter(matchScope);
 const activities=unique(paths.map(p=>({...p,event_name:activityTitle(p.project_name,p.event_name)})),'event_id','event_name');
 const visible=files.filter(f=>f.title.toLowerCase().includes(search.toLowerCase())&&
  (!(ready&&(flat?event:project)||task)||f.paths.some((p:any)=>matchScope(p)&&(!task||p.task_id===task))));
 return <div className="file-picker"><input aria-label="搜索文件名称" placeholder="搜索文件名称" value={search} onChange={e=>setSearch(e.target.value)}/><div className="form-grid">{ready&&!flat&&<select aria-label="筛选项目" value={project} onChange={e=>{setProject(e.target.value);setEvent('');setTask('');}}><option value="">全部项目</option>{unique(paths,'project_id','project_name').map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select>}{ready&&flat&&<select aria-label="筛选活动" value={event} onChange={e=>{setEvent(e.target.value);setTask('');}}><option value="">全部活动</option>{activities.map(p=><option key={p.id} value={p.id}>{p.name||'名称待定'}</option>)}</select>}<select aria-label="筛选任务" value={task} onChange={e=>setTask(e.target.value)}><option value="">全部任务</option>{unique(scopedPaths,'task_id','task_name').map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></div><p className="muted">已选 {value.length} 个参考文件</p>{error&&<p className="error-box">{error}</p>}<div className="picker-options">{visible.map(f=><label className="check-inline" key={f.id}><input type="checkbox" checked={value.includes(f.id)} onChange={e=>onChange(e.target.checked?[...value,f.id]:value.filter(x=>x!==f.id))}/><span>{f.title}<small>{f.paths.map((p:any)=>[p.project_name,p.event_name,p.task_name].filter(Boolean).join(' › ')).join('；')||'尚未归类'}</small></span></label>)}</div></div>;
}
