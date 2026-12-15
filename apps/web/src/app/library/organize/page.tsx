'use client';

import {useEffect,useState} from 'react';
import {Download,FileText,MessageSquare} from 'lucide-react';
import {Shell,Empty} from '@/components/shell';
import {LibraryTabs} from '@/components/library-tabs';
import {Pagination} from '@/components/pagination';
import {TaskDialog} from '@/components/task-dialog-redesign';
import {LinkifiedText} from '@/components/linkified-text';
import {api} from '@/lib/api';
import {downloadFile} from '@/components/selection';
import {semesterKey,semesterLabel} from '@/lib/semesters';
import {activityTitle} from '@/lib/use-workspace-activities';

type Term={semester_year:number;semester_season:'spring'|'autumn'};
type Entry=Term&{
 id:string;title:string;project_name:string;event_name:string|null;event_date:string|null;
 texts:{label:string;text:string}[];
 files:{asset_id:string;version_id:string;title:string;mime?:string;uploaded_at:string;uploader_name:string|null}[];
 messages:{total:number;items:{id:string;sender_name:string;body:string;created_at:string}[]};
};
type Collection={
 types:{key:string;name:string;category:string}[];semesters:Term[];
 items:Entry[];total:number;page:number;page_size:number;workspace_mode:'two_level'|'three_level';
};
const dateText=(value:string)=>new Date(value).toLocaleDateString('zh-CN',{timeZone:'Asia/Shanghai'});

export default function OrganizeLibrary(){


 const [type,setType]=useState(''),[semester,setSemester]=useState(''),[page,setPage]=useState(0);
 const [data,setData]=useState<Collection>(),[requestError,setRequestError]=useState(''),[fileError,setFileError]=useState('');
 const [loading,setLoading]=useState(true),[revision,setRevision]=useState(0),[task,setTask]=useState<string>();
 useEffect(()=>{
  const controller=new AbortController();
  const load=async()=>{
   setLoading(true);
   setRequestError('');
   try{
    const filters=new URLSearchParams({type,semester,page:String(page)});
    const result=await api<Collection>('material-collections?'+filters,{signal:controller.signal});
    if(controller.signal.aborted)return;
    setData(result);
    const typeMissing=type&&!result.types.some(option=>option.key===type);
    if(typeMissing)setType('');
    if(typeMissing||semester&&!result.semesters.some(term=>semesterKey(term)===semester)){
     setSemester('');
     setPage(0);
    }
   }catch(e){if(!controller.signal.aborted)setRequestError((e as Error).message);}
   finally{if(!controller.signal.aborted)setLoading(false);}
  };
  void load();
  return()=>controller.abort();
 },[type,semester,page,revision]);
 const categories=[...new Set(data?.types.map(option=>option.category)||[])];
 const grouped=new Map<string,Entry[]>();
 for(const item of data?.items||[]){
  const key=semesterLabel(item),entries=grouped.get(key)||[];
  entries.push(item);
  grouped.set(key,entries);
 }
 return <Shell title="资料整理">
  <LibraryTabs/>
  <div className="project-filters material-collection-filters">
   <label>任务类型<select value={type} disabled={!data?.types.length} onChange={e=>{setType(e.target.value);setSemester('');setPage(0);setFileError('');}}>
    <option value="">{data?.types.length?'选择任务类型':data?'暂无可整理的任务':'正在读取任务类型…'}</option>
    {categories.map(category=><optgroup key={category} label={category}>{data?.types.filter(option=>option.category===category).map(option=><option key={option.key} value={option.key}>{option.name}</option>)}</optgroup>)}
   </select></label>
   <label>学期<select value={semester} disabled={!type||!data?.semesters.length} onChange={e=>{setSemester(e.target.value);setPage(0);}}>
    <option value="">所有学期</option>
    {data?.semesters.map(term=><option key={semesterKey(term)} value={semesterKey(term)}>{semesterLabel(term)}</option>)}
   </select></label>
  </div>
  {requestError?<div className="error-box" role="alert">{requestError} <button type="button" className="btn btn-quiet btn-small" onClick={()=>setRevision(value=>value+1)}>重试</button></div>:
   loading?<Empty title="正在读取资料…"/>:
   !data?.types.length?<Empty title="暂无可整理的资料"/>:
   !type?<Empty title="选择任务类型查看资料"/>:
   !data?.total?<Empty title="没有符合条件的资料"/>:
   <div className="material-collection">
    {[...grouped].map(([term,items])=><section className="material-semester" key={term} aria-label={term}>
     <h2>{term}</h2>
     <div className="material-entries">{items.map(item=>{
      const flat=data.workspace_mode==='two_level';
      const eventName=item.event_name||'名称待定';
      const hasNotes=item.texts.length>0||item.messages.total>0;
      return <article className="material-entry" key={item.id}>
       <div className="material-entry-heading">
        <div>
         <h3>{flat?activityTitle(item.project_name,eventName):eventName}</h3>
         {!flat&&<p className="material-entry-project">{item.project_name}</p>}
         <p className="material-entry-meta"><button type="button" className="material-task-title" onClick={()=>setTask(item.id)}>{item.title}</button>{item.event_date&&<time dateTime={item.event_date}>{dateText(item.event_date+'T00:00:00+08:00')}</time>}</p>
        </div>
       </div>
       <div className={`material-entry-content${hasNotes&&item.files.length?' material-entry-paired':''}`}>
        {hasNotes&&<div className="material-entry-notes">
         {item.texts.map(({label,text},index)=><div className="material-text" key={index}><strong>{label}</strong><p><LinkifiedText text={text}/></p></div>)}
         {item.messages.total>0&&<div className="material-messages">
          <h4><MessageSquare size={14} aria-hidden="true"/>{item.messages.total>item.messages.items.length?`最近 ${item.messages.items.length} 条留言（共 ${item.messages.total} 条）`:'留言'}</h4>
          {item.messages.items.map(message=><div className="material-text" key={message.id}>
           <strong>{message.sender_name}<time dateTime={message.created_at}>{dateText(message.created_at)}</time></strong>
           <p><LinkifiedText text={message.body}/></p>
          </div>)}
         </div>}
        </div>}
       {item.files.length>0&&<ul className="material-file-list" aria-label="文件">
        {item.files.map(file=><li key={file.version_id}>
         <FileText size={16} aria-hidden="true"/>
         <div><button type="button" className="material-file-title" title="打开文件" onClick={()=>{
          const open=()=>{setFileError('');void downloadFile(`assets/${file.asset_id}/versions/${file.version_id}/download`,file.title).catch(e=>setFileError(e.message));};
          open();
         }}>{file.title}<Download size={14} aria-hidden="true"/></button>
          <small>{[file.uploader_name,dateText(file.uploaded_at)].filter(Boolean).join(' · ')}</small>
         </div>
        </li>)}
       </ul>}
       </div>
      </article>;
     })}</div>
    </section>)}
    {data.total>data.page_size&&<Pagination page={data.page} onChange={setPage} total={data.total} pageSize={data.page_size}/>}
   </div>}
  {fileError&&<p className="error-box" role="alert">{fileError}</p>}
  <TaskDialog id={task} close={()=>setTask(undefined)} changed={async()=>{setRevision(value=>value+1);}}/>
 </Shell>;
}
