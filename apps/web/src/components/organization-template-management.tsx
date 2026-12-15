'use client';
import {Region} from '@/components/region';

import Link from '@/lib/tenant-navigation';
import {useRouter} from '@/lib/tenant-navigation';
import {useEffect,useRef,useState,type FormEvent} from 'react';
import {ArrowRight,Plus} from 'lucide-react';
import {Shell,Empty} from './shell';
import {Overlay} from './workspace-ui';
import {api,post} from '@/lib/api';
import {deleteTemplate,exportTemplate,type OrganizationTemplate,type OrganizationTemplateSummary} from '@/lib/organization-templates';

export function OrganizationTemplateManagement(){
 const router=useRouter();
 const [templates,setTemplates]=useState<OrganizationTemplateSummary[]>();
 const file=useRef<HTMLInputElement>(null);
 const [importing,setImporting]=useState<{format:string;events:unknown[]}|null>(null);
 const [creating,setCreating]=useState(false);
 const [name,setName]=useState('');
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');

 async function load(){
  setTemplates(await api<OrganizationTemplateSummary[]>('organization/templates'));
 }
 useEffect(()=>{void load().catch(problem=>setError(problem.message));},[]);

 async function create(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  if(busy)return;
  setBusy(true);
  setError('');
  try{
   const project=await post<OrganizationTemplate>(importing?'admin/templates/import':'admin/templates',{...importing,name:name.trim()});
   router.push('/admin/templates/'+project.id);
  }catch(problem){setError((problem as Error).message);}
  finally{setBusy(false);}
 }

 async function run(work:()=>Promise<void>){
  if(busy)return;
  setBusy(true);setError('');
  try{await work();}catch(problem){setError((problem as Error).message);}
  finally{setBusy(false);}
 }
 async function upload(source:File){
  if(source.size>18*1024*1024)throw Error('模板文件不能超过 18 MB');
  let data;
  try{data=JSON.parse(await source.text());}catch{throw Error('无法读取模板，请选择导出的 JSON 文件');}
  if(data?.format!=='org-os-project-template-v1'||!Array.isArray(data.events))throw Error('请选择 Org OS 导出的项目模板文件');
  setImporting({format:data.format,events:data.events});
  setName(String(data.name??''));setCreating(true);
 }

 const rows=templates;
 return <Shell title="模板管理" action={<Region name="template.actions" items={{
   import:<><input ref={file} type="file" hidden accept=".json,application/json" aria-label="选择模板文件" onChange={e=>{
    const source=e.target.files?.[0];e.target.value='';if(source)void run(()=>upload(source));
   }}/><button className="btn btn-secondary" disabled={busy} onClick={()=>file.current?.click()}>导入模板</button></>,
   create:<button type="button" className="btn btn-primary" onClick={()=>{setError('');setImporting(null);setName('');setCreating(true);}}><Plus size={16}/>新建项目模板</button>,
  }}/>}>
  {!creating&&error&&<p className="error-box" role="alert">{error}</p>}
  {rows?.length?<div className="project-grid large">{rows.map(project=><article className="project-card" key={project.id}>
   <Link className="project-card-main" href={'/admin/templates/'+project.id}>
    <span className="project-symbol">{project.name.slice(0,1)}</span>
    <h4>{project.name}</h4>
    <p>{project.events.length} 个活动 · {project.events.reduce((total,event)=>total+event.task_count,0)} 项任务</p>
    <ArrowRight size={16} aria-hidden="true"/>
   </Link>
   <div className="project-card-actions">
    <Region name="template.actions" items={{
   open:<Link className="btn btn-quiet" href={'/admin/templates/'+project.id}>编辑</Link>,
   export:<button type="button" className="btn btn-quiet" disabled={busy} onClick={()=>void run(()=>exportTemplate(project))}>导出模板</button>,
   delete:<button type="button" className="btn btn-quiet" disabled={busy} onClick={()=>void run(async()=>{if(await deleteTemplate(project))await load();})}>删除模板</button>,
  }}/>
   </div>
  </article>)}</div>:<Empty title={!templates?'正在读取模板…':'暂无项目模板'}/>}
  {creating&&<Overlay title={importing?'导入模板':'新建项目模板'} className="project-start-dialog" close={()=>{if(!busy)setCreating(false);}}>
   <form className="form-stack" onSubmit={create}>
    {importing&&<p>包含 {importing.events.length} 个活动。导入后会创建一份独立模板，现有模板会保留。</p>}
    <label>项目名称<input required autoFocus maxLength={120} value={name} onChange={event=>setName(event.target.value)}/></label>
    {error&&<p className="error-box" role="alert">{error}</p>}
    <button className="btn btn-primary" disabled={busy}>{busy?'正在创建…':importing?'确认导入':'创建项目模板'}</button>
   </form>
  </Overlay>}
 </Shell>;
}
