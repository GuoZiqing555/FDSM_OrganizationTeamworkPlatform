'use client';
import {Region} from '@/components/region';
import {tenantPath} from '@/lib/tenant-path';

import Link from '@/lib/tenant-navigation';
import {useRouter} from '@/lib/tenant-navigation';
import {useEffect,useState} from 'react';
import {ArrowUpRight,Copy,Plus} from 'lucide-react';
import {Empty,Shell} from '@/components/shell';
import {api,patch,post} from '@/lib/api';
import {useActor} from '@/lib/use-actor';
import {useFeatures} from '@/lib/features';
import {organizationCan} from '@/lib/organization-permissions';
import {showcaseAPI,showcasePage,type ShowcaseSummary} from '@/lib/organization-showcase';
import '@/app/organization-showcase.css';

export default function ShowcaseLibrary(){
 const {ready,flags}=useFeatures(),actor=useActor(),router=useRouter();
 const mayManage=organizationCan(actor,'showcase_manage',['admin']);
 const available=ready&&flags.showcase&&(mayManage||organizationCan(actor,'showcase_view','members'));
 const [items,setItems]=useState<ShowcaseSummary[]>();
 const [canManage,setCanManage]=useState(false);
 const [filter,setFilter]=useState<'all'|'draft'|'published'>('all'),[search,setSearch]=useState('');
 const [error,setError]=useState(''),[busy,setBusy]=useState(false),[retry,setRetry]=useState(0);
 useEffect(()=>{
  if(!available)return;
  const controller=new AbortController();
  setError('');
  void api<{items:ShowcaseSummary[];can_manage:boolean}>(showcaseAPI,{signal:controller.signal}).then(data=>{
   if(!controller.signal.aborted){setItems(data.items);setCanManage(data.can_manage);}
  }).catch(problem=>{if(!controller.signal.aborted)setError(problem.message);});
  return()=>controller.abort();
 },[available,mayManage,retry]);

 async function manage(item:ShowcaseSummary,action:'copy'|'unpublish'|'delete'){
  if(busy)return;
  if(action==='delete'&&!window.confirm(`删除「${item.title}」？删除后将无法恢复，公开链接会立即失效。`))return;
  setBusy(true);setError('');
  try{
   if(action==='copy'){
    const result=await post<ShowcaseSummary>(showcaseAPI,{copy_id:item.id});
    router.push(`${showcasePage}/${result.id}`);
   }else{
    const result=await patch<ShowcaseSummary>(`${showcaseAPI}/${item.id}`,{action,expected_revision:item.revision});
    setItems(current=>action==='delete'?current?.filter(row=>row.id!==item.id):current?.map(row=>row.id===item.id?result:row));
   }
  }catch(problem){setError((problem as Error).message);}finally{setBusy(false);}
 }

 const needle=search.trim().toLocaleLowerCase();
 const rows=items?.filter(item=>(canManage?(filter==='all'||(filter==='published')===!!item.published):!!item.published)&&item.title.toLocaleLowerCase().includes(needle));
 return <Shell title="电子海报" action={<Region name="showcase.actions" items={{
   create:available&&canManage&&<Link href={showcasePage+'/new'} className="btn btn-primary"><Plus size={16}/>新建海报</Link>,
  }}/>}>
  {!available?<Empty title={ready&&actor?'组织宣传页不可用':'正在加载…'}/>:<>
   {error&&<p className="error-box" role="alert">{error} {!items&&<button type="button" className="btn btn-quiet btn-small" onClick={()=>setRetry(value=>value+1)}>重试</button>}</p>}
   {!items?!error&&<Empty title="正在读取海报…"/>:items.length===0?<section className="poster-library-sheet">
    <Empty title={canManage?'还没有电子海报':'暂无已发布的电子海报'}>{canManage?'选择要展示的部门和活动，生成可分享的组织宣传页。':null}</Empty>
   </section>:<section className="poster-library-sheet" aria-label="海报列表">
    <div className="poster-library-toolbar">
     {canManage&&<div className="poster-library-filters" role="group" aria-label="按发布状态筛选">
      {([['all','全部'],['draft','草稿'],['published','已发布']] as const).map(([value,label])=>
       <button type="button" key={value} aria-pressed={value===filter} onClick={()=>setFilter(value)}>{label}</button>)}
     </div>}
     <input type="search" aria-label="搜索海报" placeholder="搜索海报标题" value={search} onChange={event=>setSearch(event.target.value)}/>
    </div>
    {rows?.length?<ul className="poster-library-list">{rows.map(item=><li key={item.id}>
     <Link className="poster-entry-title" href={canManage?`${showcasePage}/${item.id}`:item.published!.path}>
      <strong>{item.title}</strong>
      <small>{item.departments} 个部门 · {item.activities} 场活动 · {new Date(item.updated_at).toLocaleDateString('zh-CN',{timeZone:'Asia/Shanghai'})} 更新</small>
     </Link>
     <span className="poster-entry-status" data-published={!!item.published}>{item.published?'已发布':item.stopped?'已停止访问':'草稿'}</span>
     <div className="poster-entry-actions">
      <Region name="showcase.record.actions" items={{
   copy:canManage&&<button type="button" className="btn btn-quiet btn-small" disabled={busy} aria-label={'复制 '+item.title} onClick={()=>void manage(item,'copy')}><Copy size={15}/>复制</button>,
   open:item.published&&<a className="btn btn-quiet btn-small" href={tenantPath(item.published.path)} target="_blank" rel="noopener noreferrer" aria-label={'打开 '+item.title}>打开<ArrowUpRight size={14}/></a>,
   unpublish:canManage&&item.published&&<button type="button" className="btn btn-quiet btn-small" disabled={busy} aria-label={'停止访问 '+item.title} onClick={()=>void manage(item,'unpublish')}>停止访问</button>,
   remove:canManage&&<button type="button" className="btn btn-quiet btn-small danger-text" disabled={busy} aria-label={'删除 '+item.title} onClick={()=>void manage(item,'delete')}>删除</button>,
  }}/>
     </div>
    </li>)}</ul>:<Empty title="未找到匹配的海报"/>}
   </section>}
  </>}
 </Shell>;
}
