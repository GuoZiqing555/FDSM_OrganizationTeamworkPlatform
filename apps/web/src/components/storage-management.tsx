'use client';
import {useEffect,useState} from 'react';
import Link from '@/lib/tenant-navigation';
import {RefreshCw} from 'lucide-react';
import {api} from '@/lib/api';

const categories={image:'图片',video:'视频',audio:'音频',document:'文档',archive:'压缩包',other:'其他'};
type Category=keyof typeof categories;
type Project={id:string;name:string;bytes:number};
type Overview={
 quota_bytes:number|null;bytes:number;objects:number;trash_bytes:number;backend:'local'|'object';max_upload_mib:number;
 projects:Project[];categories:Record<Category,number>;
 largest:{asset_id:string|null;name:string;bytes:number;category:Category;deleted:boolean}[];
 activity:{day:string;slots:number;people:number}[];today:string;
};
type SystemUsage={bytes:number|null;runtime_bytes:number|null;database_bytes:number|null};
const format=(value:number)=>{
 const units=['B','KiB','MiB','GiB','TiB'];
 const index=value>0?Math.min(4,Math.floor(Math.log(value)/Math.log(1024))):0;
 return `${(value/1024**index).toLocaleString('zh-CN',{maximumFractionDigits:index?2:0})} ${units[index]}`;
};
const share=(bytes:number,total:number)=>total?bytes/total*100:0;
const percent=(bytes:number,total:number)=>share(bytes,total).toLocaleString('zh-CN',{maximumFractionDigits:1})+'%';
const typeList=Object.keys(categories) as Category[];
const dayMs=86400000;

function ActivityChart({data}:{data:Overview}){
 const [selected,setSelected]=useState<string>();
 const end=Date.parse(data.today),start=end-364*dayMs;
 const offset=(new Date(start).getUTCDay()+6)%7;
 const lookup=new Map(data.activity.map(row=>[row.day,row]));
 const days=Array.from({length:365},(_,i)=>{
  const date=new Date(start+i*dayMs),day=date.toISOString().slice(0,10);
  return {day,slots:lookup.get(day)?.slots||0,people:lookup.get(day)?.people||0,month:date.getUTCMonth()+1,first:date.getUTCDate()===1,week:Math.floor((i+offset)/7)+1};
 });
 const activeDays=days.filter(day=>day.slots>0).length;
 const levels=[1,4,12,32];
 const chosen=selected&&days.find(day=>day.day===selected);
 return <section className="panel storage-panel storage-activity">
  <div className="storage-heading"><h2>系统活跃度</h2><span>最近 365 天 · {activeDays} 天有使用记录</span></div>
  <div className="contribution-scroll" tabIndex={0} aria-label="每日使用强度热图，可横向滚动">
   <div className="contribution-calendar">
    <div className="contribution-months">{days.filter(day=>day.first).map(day=><span key={day.day} style={{gridColumn:day.week}}>{day.month}月</span>)}</div>
    <div className="contribution-labels" aria-hidden="true"><span>周一</span><span>周三</span><span>周五</span><span>周日</span></div>
    <div className="contribution-grid" aria-label="每日活跃时段">
     {days.map((day,index)=><span key={day.day} style={{gridRow:(index+offset)%7+1,gridColumn:day.week}}
      data-level={levels.filter(level=>day.slots>=level).length} title={`${day.day} · ${day.people} 人 · ${day.slots} 个活跃时段`}
      onPointerEnter={()=>setSelected(day.day)} onClick={()=>setSelected(day.day)}/>)}
    </div>
   </div>
  </div>
  <div className="contribution-caption">
   <span>{chosen?`${chosen.day} · ${chosen.people} 人 · ${chosen.slots} 个活跃时段`:'北京时间 · 同一账号每 15 分钟最多计一个活跃时段'}</span>
   <span className="contribution-key">少{[0,1,2,3,4].map(level=><i key={level} data-level={level}/>)}多</span>
  </div>
 </section>;
}

export function StorageManagement(){
 const [data,setData]=useState<Overview>(),[loading,setLoading]=useState(true);
 const [savedLimit,setSavedLimit]=useState<number>();
 const [system,setSystem]=useState<SystemUsage>();
 const [error,setError]=useState(''),[systemError,setSystemError]=useState('');
 async function load(force=false){
  setLoading(true);setError('');
  setSystemError('');
  void api<SystemUsage>('admin/storage/system').then(setSystem).catch(e=>setSystemError(e.message));
  void api<{max_upload_mib:number}>('admin/storage/policy').then(policy=>setSavedLimit(policy.max_upload_mib)).catch(()=>{});
  try {setData(await api<Overview>('admin/storage'+(force?'?refresh=true':'')));}
  catch(e:any){setError(e.message);}
  finally{setLoading(false);}
 }
 useEffect(()=>{void load();},[]);
 const projectRow=(project:Project)=><div className="storage-project-row" key={project.id}>
  {project.id==='unassigned'?<span>{project.name}</span>:<Link href={`/projects/${project.id}`}>{project.name}</Link>}
  <div className="storage-bar" aria-hidden="true"><i style={{width:`${share(project.bytes,data?.bytes||0)}%`}}/></div>
  <strong>{format(project.bytes)}</strong><span>{percent(project.bytes,data?.bytes||0)}</span>
 </div>;
 const knownSize=(value:number|null)=>value===null?'无法读取':format(value);
 return <div className="storage-management">
  {error&&<p role="alert" className="error-box">{error}</p>}
  <section className="panel storage-panel storage-overview">
   <div className="storage-heading"><h2>文件占用</h2><button type="button" className="btn btn-quiet" onClick={()=>void load(true)} disabled={loading}><RefreshCw size={15}/>刷新</button></div>
   {data?<div className="storage-usage-metrics">
    <div><div className="storage-total"><strong>{format(data.bytes)}</strong><span>{data.objects.toLocaleString('zh-CN')} 个文件对象</span></div>
     <p>{data.backend==='local'?'本地存储':'对象存储'} · {data.quota_bytes==null?'未设置组织空间上限':'服务器分配的可用空间共 '+(data.quota_bytes/1024**3).toLocaleString('zh-CN',{maximumFractionDigits:3})+' GB'} · 回收站占用 {format(data.trash_bytes)}</p></div>
    <div><h3>系统本体</h3>{system?<><div className="storage-total"><strong>{knownSize(system.bytes)}</strong></div>
     <p>程序和依赖 {knownSize(system.runtime_bytes)} · 数据库 {knownSize(system.database_bytes)}</p></>:<p>{systemError||'正在统计系统占用…'}</p>}</div>
   </div>
    :loading&&<p role="status">正在读取文件清单…</p>}
   <div className="storage-upload-limit"><div><h3>单文件上传上限</h3><p>由部署平台设置</p></div><strong>{savedLimit??data?.max_upload_mib??'—'}{(savedLimit??data?.max_upload_mib)!==undefined?' MiB':''}</strong></div>
  </section>
  {data&&<>
   <div className="storage-breakdown">
    <section className="panel storage-panel">
     <div className="storage-heading"><h2>各项目占用</h2></div>
     <p>共享文件按关联项目分摊，百分比以总占用为基准。</p>
     {data.projects.length?data.projects.slice(0,8).map(projectRow):<p>暂无项目文件</p>}
     {data.projects.length>8&&<details><summary>查看其余 {data.projects.length-8} 个分类</summary>{data.projects.slice(8).map(projectRow)}</details>}
    </section>
    <section className="panel storage-panel">
     <div className="storage-heading"><h2>文件类型占比</h2></div>
     <div className="storage-stacked" aria-hidden="true">{typeList.map((type,index)=><i key={type} data-type={index} style={{width:`${share(data.categories[type],data.bytes)}%`}}/>)}</div>
     <div className="storage-types">{typeList.map((type,index)=><div key={type}><i data-type={index}/><span>{categories[type]}</span><strong>{format(data.categories[type])}</strong><span>{percent(data.categories[type],data.bytes)}</span></div>)}</div>
    </section>
   </div>
   <ActivityChart data={data}/>
   <section className="panel storage-panel">
    <div className="storage-heading"><h2>大文件</h2><span>按占用量降序 · 前 20 个</span></div>
    {data.largest.length?<div className="storage-table-scroll"><table className="storage-files">
     <thead><tr><th scope="col">文件名称</th><th scope="col">类型</th><th scope="col">占用</th></tr></thead>
     <tbody>{data.largest.map((row,index)=><tr key={index}><td>{row.asset_id&&!row.deleted?<Link href={`/assets/${row.asset_id}`}>{row.name}</Link>:row.name}{row.deleted&&<small> · 回收站</small>}</td>
      <td>{categories[row.category]}</td><td>{format(row.bytes)}</td></tr>)}</tbody>
    </table></div>:<p>暂无已存储的文件</p>}
   </section>
  </>}
 </div>;
}
