'use client';
import {Region} from '@/components/region';

import {Suspense,useEffect,useState} from 'react';
import {useSearchParams} from '@/lib/tenant-navigation';
import Link from '@/lib/tenant-navigation';
import {Share2,ChevronRight} from 'lucide-react';
import {Shell,Empty} from '@/components/shell';
import {Overlay} from '@/components/workspace-ui';
import {api} from '@/lib/api';
import {useActor} from '@/lib/use-actor';
import {useOrganizationBrand} from '@/lib/organization-brand';
import {shareRequest as send,sharedWorkspaceHref,type ShareGrant as Grant} from '@/lib/organization-sharing';
import {ShareOffering} from '@/components/share-offering';
import {SharedWorkspacePage} from '@/components/shared-workspace-page';
import './sharing.css';

type Listed={organization:string;grants:Grant[]};
type Person={id:string;display_name:string;username:string;identity:string;org_unit:string|null};
const labels={pending:'待接收',accepted:'已授权',expired:'已到期',revoked:'已撤回'};

export default function SharedProjects(){
 return <Suspense fallback={<p className="muted">正在读取共享项目…</p>}><SharingRoute/></Suspense>;
}
function SharingRoute(){
 const query=useSearchParams(),grant=query.get('grant'),event=query.get('event'),view=query.get('view'),documentId=query.get('document');
 if(grant)return <SharedWorkspacePage key={`${grant}/${event||''}/${view||''}`} grantId={grant} eventId={event} view={view} documentId={documentId}/>;
 return <SharingManagement/>;
}

function SharingManagement(){
 const brand=useOrganizationBrand(),actor=useActor(),admin=actor?.role==='admin';
 const [data,setData]=useState<Listed>(),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const [invite,setInvite]=useState(false),[approval,setApproval]=useState<Grant>(),[members,setMembers]=useState<string[]>([]);
 const [search,setSearch]=useState(''),[people,setPeople]=useState<Person[]>([]),[peoplePage,setPeoplePage]=useState(0);
 const [projects,setProjects]=useState<{id:string;name:string}[]>([]),[feedback,setFeedback]=useState('');
 const reload=()=>send<Listed>({action:'list'}).then(setData);
 useEffect(()=>{if(brand.managed&&actor?.id)void reload().catch(e=>setError(e.message));},[brand.managed,actor?.id]);
 useEffect(()=>{
  if(!approval)return;
  let current=true;
  const timer=window.setTimeout(()=>{
   api<Person[]>(`people?limit=25&offset=${peoplePage*25}&search=${encodeURIComponent(search)}`)
    .then(items=>{if(current)setPeople(items);}).catch(e=>{if(current)setFeedback(e.message);});
  },150);
  return()=>{current=false;clearTimeout(timer);};
 },[approval,search,peoplePage]);
 async function perform(work:()=>Promise<void>,dialog=false){
  setBusy(true);setError('');setFeedback('');
  try{await work();}catch(e:any){(dialog?setFeedback:setError)(e.message);}
  finally{setBusy(false);}
 }
 function offer(){
  setFeedback('');setInvite(true);
  void api<any[]>('projects').then(rows=>setProjects(rows.filter(row=>!row.system_key))).catch(e=>setError(e.message));
 }
 function chooseMembers(grant:Grant){
  setFeedback('');setSearch('');setPeople([]);setPeoplePage(0);
  setMembers(grant.members.length?grant.members:actor?.id?[actor.id]:[]);
  setApproval(grant);
 }
 return <Shell title="跨组织共享" breadcrumbs={[{href:'/projects',label:'工作台'},{href:'/sharing',label:'跨组织共享'}]}
  action={<Region name="sharing.actions" items={{
   offer:brand.managed&&admin?<button className="btn btn-primary" onClick={offer}><Share2 size={16}/>共享项目</button>:undefined,
  }}/>}>
  {error&&<p className="error-box" role="alert">{error}</p>}
  {!brand.managed?<Empty title="跨组织共享由部署平台提供"/>:<>
   {admin&&data&&<section className="panel shared-identity"><span className="muted">本组织编号</span><code>{data.organization}</code>
    <button className="btn btn-quiet" onClick={()=>void navigator.clipboard.writeText(data.organization).catch(()=>setError('请手动复制组织编号'))}>复制编号</button></section>}
   {data?.grants.length?<section className="panel shared-invitations">{data.grants.map(grant=>{
    const received=grant.guest===data.organization;
    return <div className="list-row" key={grant.id}><div><strong>{[grant.project_name,grant.event_name].filter(Boolean).join(' · ')}</strong>
     <p className="muted">{received?'来自 '+grant.host_name:grant.guest?'共享给 '+grant.guest_name:grant.link_kind==='organization'?'组织分享链接':'公开链接'} · {grant.access==='edit'?'协同编辑':'只读'} · {grant.expires?`截止 ${new Date(grant.expires).toLocaleDateString('zh-CN')}`:'撤回前有效'}</p></div>
     <span className="muted">{labels[grant.status]}</span>
     <div className="shared-actions"><Region name="sharing.actions" items={{
   open:received&&grant.status==='accepted'&&(!admin||grant.members.includes(actor.id))&&<Link className="btn btn-primary"
      href={sharedWorkspaceHref(grant.id,{event:grant.event_id})}>{grant.event_id?'打开活动':'打开项目'}<ChevronRight size={15}/></Link>,
   membership:admin&&received&&['pending','accepted'].includes(grant.status)&&<button className="btn btn-quiet" onClick={()=>chooseMembers(grant)}>{grant.status==='pending'?'接收并选择人员':'修改访问人员'}</button>,
   revoke:admin&&['pending','accepted'].includes(grant.status)&&<button className="btn btn-quiet" disabled={busy} onClick={()=>{
       if(confirm('撤回后，受邀人员将失去此项目的访问权限。继续吗？'))void perform(async()=>{await send({action:'revoke',grant:grant.id});await reload();});
      }}>撤回</button>,
  }}/></div>
    </div>;
   })}</section>:data?<Empty title="暂无共享项目"/>:!error&&<p className="muted">正在读取共享项目…</p>}
  </>}
  {invite&&<ShareOffering projects={projects} close={()=>setInvite(false)} onCreated={()=>void reload().catch(problem=>setError(problem.message))}/>}
  {approval&&<Overlay title={approval.project_name+' · 可访问人员'} close={()=>!busy&&setApproval(undefined)}>
   <div className="shared-form">
    <label>搜索本组织人员<input value={search} onChange={event=>{setSearch(event.target.value);setPeoplePage(0);}} placeholder="姓名或用户名"/></label>
    <div className="shared-people">{people.map(person=><label className="shared-person" key={person.id}>
     <input type="checkbox" checked={members.includes(person.id)} onChange={event=>setMembers(ids=>event.target.checked?[...ids,person.id]:ids.filter(id=>id!==person.id))}/>
     <strong>{person.display_name}</strong><span className="muted">{[person.org_unit,person.identity,person.username].filter(Boolean).join(' · ')}</span></label>)}
     {!people.length&&<p className="muted">当前没有匹配人员</p>}</div>
    <div className="shared-section-heading"><span className="muted">已选择 {members.length} 人</span><div className="shared-actions">
     <button className="btn btn-quiet" disabled={!peoplePage} onClick={()=>setPeoplePage(value=>value-1)}>上一页</button>
     <button className="btn btn-quiet" disabled={people.length<25} onClick={()=>setPeoplePage(value=>value+1)}>下一页</button></div></div>
    {feedback&&<p className="error-box" role="alert">{feedback}</p>}
    <div className="shared-actions"><button className="btn btn-primary" disabled={busy||!members.length} onClick={()=>void perform(async()=>{
     await send({action:'respond',grant:approval.id,members});setApproval(undefined);await reload();
    },true)}>{approval.status==='pending'?'接收共享':'保存人员'}</button></div>
   </div>
  </Overlay>}
 </Shell>;
}
