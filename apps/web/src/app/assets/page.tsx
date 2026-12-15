'use client';
import {FilterToggle} from '@/components/phone/controls';
import {tenantPath} from '@/lib/tenant-path';

import {useEffect,useRef,useState} from 'react';
import Link from '@/lib/tenant-navigation';
import {Region} from '@/components/region';
import {Pagination} from '@/components/pagination';
import {LibraryTabs} from '@/components/library-tabs';
import {api,post,remove} from '@/lib/api';
import {Shell,Empty} from '@/components/shell';
import {downloadFile} from '@/components/selection';
import {useActor} from '@/lib/use-actor';
import {PermissionButton} from '@/components/permission-settings';
import {useUploadQueue} from '@/components/upload-queue';
import {FileArchive,FileAudio,FileImage,FileSpreadsheet,FileText,FileVideo,Link as LinkIcon} from 'lucide-react';
const emptyFilters={search:'',project:'',event:'',person:'',type:'',from:'',to:''};
function AssetIcon({item}:{item:any}){const name=String(item.title||'').toLowerCase(),mime=String(item.mime||'').toLowerCase();if(item.display_kind==='图片集'||/zip|rar|7z|tar|gzip/.test(mime)||/\.(zip|rar|7z|tar|gz)$/i.test(name))return <FileArchive/>;if(/pdf/.test(mime)||/\.pdf$/i.test(name))return <FileText/>;if(/spreadsheet|excel|csv/.test(mime)||/\.(xlsx?|csv)$/i.test(name))return <FileSpreadsheet/>;if(/word|document/.test(mime)||/\.(docx?|md|txt)$/i.test(name))return <FileText/>;if(/image/.test(mime)||/\.(png|jpe?g|gif|webp|svg)$/i.test(name))return <FileImage/>;if(/video/.test(mime)||/\.(mp4|mov|avi|mkv)$/i.test(name))return <FileVideo/>;if(/audio/.test(mime)||/\.(mp3|wav|m4a|aac)$/i.test(name))return <FileAudio/>;if(/^https?:\/\//.test(name))return <LinkIcon/>;return <FileText/>;}
import {useFeatures} from '@/lib/features';

export default function AssetsPage(){
 const {flags,ready}=useFeatures();
 const flat=flags.workspace_mode==='two_level';
 const {enqueue}=useUploadQueue();
 const actor=useActor(),[filters,setFilters]=useState(emptyFilters),[page,setPage]=useState(1),[data,setData]=useState<any>({items:[],projects:[],events:[],people:[],types:[],total:0,page_size:25});
 const [error,setError]=useState(''),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[revision,setRevision]=useState(0),input=useRef<HTMLInputElement>(null);
 useEffect(()=>{let live=true;setLoading(true);const timer=setTimeout(()=>{const query={...filters,project:ready&&!flat?filters.project:'',event:ready&&flat?filters.event:'',page:String(page)};api('asset-library?'+new URLSearchParams(query)).then(d=>{if(live){if(page>1&&page>Math.max(1,Math.ceil(d.total/d.page_size))){setPage(Math.max(1,Math.ceil(d.total/d.page_size)));return;}setData(d);setError('');}}).catch(e=>{if(live)setError(e.message);}).finally(()=>{if(live)setLoading(false);});},200);return()=>{live=false;clearTimeout(timer);};},[filters,page,revision,ready,flat]);
 useEffect(()=>setPage(1),[flat]);
 function filter(key:string,value:string){setFilters(f=>({...f,[key]:value}));setPage(1);}
 async function parseAsset(item:any,kind:'sheet'|'word'){setBusy(true);setError('');try{const result=await post<any>('documents/parse-asset',{asset_id:item.asset_id,version_id:item.version_id,kind});location.href=tenantPath('/documents/'+result.id);}catch(e:any){setError(e.message);}finally{setBusy(false);}}
 const canParse=ready&&flags.documents&&!!actor&&!['guest','leader'].includes(actor.role);
 async function deleteAsset(item:any){if(!window.confirm('确定删除“'+item.title+'”吗？删除后管理员仍可从回收站恢复。'))return;setBusy(true);setError('');try{await remove('asset/'+item.asset_id);setRevision(r=>r+1);}catch(e:any){setError(e.message);}finally{setBusy(false);}}
 async function upload(files:FileList|null){if(!files?.length)return;setError('');for(const file of Array.from(files)){if(file.size>2*1024**3){setError(`${file.name} 超过 2 GB`);continue;}enqueue({file,endpoint:'assets/upload',onDone:()=>setRevision(r=>r+1)});}if(input.current)input.current.value='';}
 return <Shell title="文件库" action={<Region name="files.actions" items={{
   upload:actor&&!['leader','guest'].includes(actor.role)&&<><input ref={input} hidden type="file" multiple onChange={e=>void upload(e.target.files)}/><button className="btn btn-primary" disabled={busy} onClick={()=>input.current?.click()}>{busy?'正在上传…':'上传资料'}</button></>,
  }}/>}>
  <LibraryTabs/>
  <div className="library-filters" data-filter-panel><FilterToggle values={[...Object.entries(filters).filter(([k])=>k!=="search").map(([,v])=>v)]}/><label data-filter-search>搜索名称<input type="search" placeholder="文件名称" value={filters.search} onChange={e=>filter('search',e.target.value)}/></label>
  {([...(ready?[flat?{key:'event',label:'所属活动',options:data.events}:{key:'project',label:'所属项目',options:data.projects}]:[]),{key:'person',label:'上传人',options:data.people},{key:'type',label:'任务类型',options:data.types}]).map(field=><label key={field.key}>{field.label}<select value={(filters as any)[field.key]} onChange={e=>filter(field.key,e.target.value)}><option value="">全部</option>{(field.options??[]).map((o:any)=><option key={o.id} value={o.id}>{o.name}</option>)}</select></label>)}
  <label>上传时间从<input type="date" value={filters.from} onChange={e=>filter('from',e.target.value)}/></label><label>至<input type="date" value={filters.to} onChange={e=>filter('to',e.target.value)}/></label><button className="btn btn-quiet" onClick={()=>{setFilters(emptyFilters);setPage(1);}}>清除筛选</button></div>
  {error&&<p className="error-box" role="alert">{error}</p>}
  <section className="panel"><div className="panel-head"><h3>上传记录</h3><span className="muted">{loading?'正在筛选…':`${data.total} 条 · 含历史版本`}</span></div>
  <div aria-busy={loading}>{!data.items.length?<Empty title={loading?'正在加载资料…':'没有符合条件的资料'}/>:<div className="library-records">{data.items.map((item:any)=>{const name=String(item.title||''),excel=/\.(xlsx|csv)$/i.test(name)||/spreadsheet|excel|csv/i.test(item.mime||''),word=/\.docx$/i.test(name)||/wordprocessing|msword/i.test(item.mime||'');return <article key={item.version_id}><div className="library-record-main"><span className="library-file-icon" aria-hidden="true"><AssetIcon item={item}/></span><div><Link className="library-file-title" href={`/assets/${item.asset_id}`}>{item.display_kind==='图片集'?`[图片集] ${item.title}`:item.title}</Link><p>{item.display_kind||'文件'} · {item.uploader_name||'未知人员'} · {new Date(item.uploaded_at).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})} · 第 {item.version_no} 版</p><div className="library-paths">{item.paths.length?item.paths.map((p:any,i:number)=><Link key={i} href={p.task_id?`${p.event_id?`/events/${p.event_id}`:`/projects/${p.project_id}`}?task=${p.task_id}`:`/projects/${p.project_id}`}>{p.project_name}{p.event_name?` › ${p.event_name}`:''}{p.task_name?` › ${p.task_name}`:''}{p.type_name?` · ${p.type_name}`:''}</Link>):<span>独立资料</span>}</div></div></div><div className="button-group"><Region name="file.actions" items={{
   permissions:<PermissionButton resource="asset" id={item.asset_id} restricted={item.permissions_restricted} changed={()=>setRevision(r=>r+1)}/>,
   parseExcel:canParse&&excel&&<button className="btn btn-quiet" disabled={busy} onClick={()=>void parseAsset(item,'sheet')}>解析 Excel</button>,
   parseWord:canParse&&word&&<button className="btn btn-quiet" disabled={busy} onClick={()=>void parseAsset(item,'word')}>解析 Word</button>,
   download:<button className="btn btn-secondary" onClick={()=>downloadFile(`assets/${item.asset_id}/versions/${item.version_id}/download`,item.title).catch(e=>setError(e.message))}>下载</button>,
   remove:item.can_delete&&<button className="btn btn-quiet danger-text" disabled={busy} onClick={()=>void deleteAsset(item)}>删除</button>,
  }}/></div></article>})}</div>}</div>
  <Pagination page={page-1} onChange={p=>setPage(p+1)} total={data.total} pageSize={data.page_size} disabled={loading||busy}/>
  </section>
 </Shell>;
}
