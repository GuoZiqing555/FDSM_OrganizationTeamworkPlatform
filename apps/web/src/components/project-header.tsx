'use client';
import {tenantPath} from '@/lib/tenant-path';

import Link from '@/lib/tenant-navigation';
import {useEffect,useRef,useState} from 'react';
import {useRouter} from '@/lib/tenant-navigation';
import {deleteTemplate,exportTemplate} from '@/lib/organization-templates';
import {patch} from '@/lib/api';
import {downloadFile} from './selection';
import {useActor} from '@/lib/use-actor';
import {ToolToggle} from './phone/controls';
import {semesterLabel} from '@/lib/semesters';
import {ShareButton} from './share-offering';
import {useSharedWorkspace} from '@/lib/shared-workspace';
import {Region} from './region';
export function ProjectHeader({project,page,onRenamed,template=false}:{project:any;page?:'时间线'|'活动总结';onRenamed?:(p:any)=>void;template?:boolean}){
 const actor=useActor(),[editing,setEditing]=useState(false),[name,setName]=useState(project.name),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const router=useRouter();
 const shared=useSharedWorkspace();
 const saving=useRef(false),cancel=useRef(false);
 const editable=shared?shared.editProject:template?actor?.role==='admin':actor&&!['leader','guest'].includes(actor.role)&&!project.system_key;
 const base=template?`admin/templates/${project.id}`:`projects/${project.id}`;
 useEffect(()=>setName(project.name),[project.name]);
 async function rename(){
   if(cancel.current){cancel.current=false;return;}
   if(saving.current)return;
   const value=name.trim();
   if(!value){setError('项目名称不能为空');return;}
   if(value===project.name){setEditing(false);return;}
   saving.current=true;setBusy(true);setError('');
   try{const updated=shared?await shared.rename(value,project.version):await patch(base,{name:value,expected_version:project.version,...(template?{action:'rename'}:{})});onRenamed?.({...project,...updated});setEditing(false);}catch(e:any){setError(e.message);}finally{saving.current=false;setBusy(false);}
 }
 async function download(kind:string,filename:string){setBusy(true);setError('');try{
   if(shared?.full)await shared.exportFile(kind==='archive.zip'?'archive':'assignments',filename);
   else await downloadFile(`projects/${project.id}/${kind}`,filename);
 }catch(e:any){setError(e.message);}finally{setBusy(false);}}
 async function removeShared(){
   if(!shared?.full||!confirm(`将「${project.name}」移到源组织的回收站？`))return;
   setBusy(true);setError('');
   try{await shared.remove('project',project.id);location.href=tenantPath('/projects');}
   catch(problem){setError((problem as Error).message);}finally{setBusy(false);}
 }
 async function templateAction(action:'export'|'delete'){
   setBusy(true);setError('');
   try{
     if(action==='export')await exportTemplate(project);
     else if(await deleteTemplate(project))router.replace('/admin/templates');
   }catch(e:any){setError(e.message);}finally{setBusy(false);}
 }
 return <header className="project-heading">
   <div className="project-heading-top"><nav className="project-breadcrumb" aria-label="当前位置">
    {template?<><Link href="/admin">管理设置</Link><span>›</span><Link href="/admin/templates">模板管理</Link><span>›</span><span aria-current="page">{project.name}</span></>:
     <>{shared?.publicView?<span>公开分享</span>:<Link href="/projects">工作台</Link>}<span>›</span><Link href={shared?shared.projectHref():`/projects/${project.id}`}>{project.name}</Link>{page&&<><span>›</span><span aria-current="page">{page}</span></>}</>}
   </nav>
    <nav className="project-heading-actions" aria-label="项目工具">
     <ToolToggle/>
     <Region name="project.actions" items={template?{
      exportTemplate:<button type="button" disabled={busy} onClick={()=>void templateAction('export')}>导出模板</button>,
      deleteTemplate:<button type="button" disabled={busy} onClick={()=>void templateAction('delete')}>删除模板</button>,
     }:{
      assignments:(!shared||shared.full&&!shared.grant.event_id)&&<button disabled={busy} onClick={()=>void download('assignments.csv',`${project.name}-分工记录.csv`)}>分工记录</button>,
      timeline:<Link href={shared?shared.projectHref('timeline'):`/projects/${project.id}/timeline`} aria-current={page==='时间线'?'page':undefined}>时间线</Link>,
      archive:(!shared||shared.full&&!shared.grant.event_id)&&<button disabled={busy} onClick={()=>void download('archive.zip',`${project.name}.zip`)}>打包下载</button>,
      summary:<Link href={shared?shared.projectHref('summary'):`/projects/${project.id}/summary`} aria-current={page==='活动总结'?'page':undefined}>活动总结</Link>,
      share:!shared&&!project.system_key&&<ShareButton admin={actor?.role==='admin'} scope={{projectId:project.id,name:project.name}}/>,
      sharing:shared&&!shared.publicView&&actor?.role==='admin'&&<Link href="/sharing">共享授权</Link>,
      remove:shared?.full&&!shared.grant.event_id&&!page&&<button disabled={busy} className="danger-text" onClick={()=>void removeShared()}>移到回收站</button>,
     }}/>
    </nav>
   </div>
   <div className="project-heading-title" data-motion-entry="page">{editing?<input autoFocus aria-label="项目名称" value={name} disabled={busy} maxLength={120} onChange={e=>setName(e.target.value)} onBlur={()=>void rename()} onKeyDown={e=>{if(e.nativeEvent.isComposing)return;if(e.key==='Enter')e.currentTarget.blur();if(e.key==='Escape'){cancel.current=true;setName(project.name);setEditing(false);}}}/>:<h1>{editable?<button title="点击修改项目名称" onClick={()=>{cancel.current=false;setEditing(true);}}>{project.name}</button>:project.name}</h1>}
    {!template&&<p>{semesterLabel(project)}{shared&&<small className="shared-origin">共享自 {shared.grant.host_name}</small>}</p>}
   </div>
   {error&&<p className="error-box" role="alert">{error}</p>}
 </header>;
}
