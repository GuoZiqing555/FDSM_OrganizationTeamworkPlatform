'use client';
import Link from '@/lib/tenant-navigation';
import {useEffect,useState} from 'react';
import {ArrowRight,FolderKanban} from 'lucide-react';
import {api} from '@/lib/api';
import {Empty,Shell} from '@/components/shell';
import {MonthCalendar} from '@/components/month-calendar';
import {PhoneHome} from '@/components/phone/home';
import {usePhone} from '@/lib/phone';
import {PersonalTasks} from '@/components/personal-tasks';
import {useFeatures} from '@/lib/features';
import {useWorkspaceActivities} from '@/lib/use-workspace-activities';
import {Region} from '@/components/region';
import {NotificationBindings} from '@/components/notification-bindings';
export default function Dashboard(){
 const phone=usePhone();

 const {flags,ready}=useFeatures();
 const flat=ready&&flags.workspace_mode==='two_level';
 const {data:activityView,error:activityError}=useWorkspaceActivities(flat);
 const [calendar,setCalendar]=useState<any>({dated:[],pending:[],loading:true}),[projects,setProjects]=useState<any[]>([]),[error,setError]=useState('');
 useEffect(()=>{let live=true;Promise.all([api('calendar'),api('projects')]).then(([c,p])=>{if(live){setCalendar(c);setProjects(p);}}).catch(e=>{if(live)setError(e.message);});return()=>{live=false;};},[]);
 const links=flat?(activityView?.activities||[]).map(a=>({id:a.id,name:a.name,href:'/events/'+a.id,description:a.project_name===a.name?'查看活动安排':a.project_name})):
  projects.map(p=>({id:p.id,name:p.name,href:'/projects/'+p.id,description:p.summary||'打开项目时间轴'}));
 const schedule=error?{dated:[],pending:[]}:calendar;
 return <Shell title="我的主页" action={!phone&&<Link className="btn btn-primary" href="/projects"><FolderKanban size={16}/>进入工作台</Link>}>
  {error&&<div className="error-box">{error}</div>}
  <Region name="home.sections" items={{
   calendar:phone?<PhoneHome calendar={schedule}/>:<MonthCalendar calendar={schedule}/>,
   workspace:<div className="home-lower" data-motion-entry="collection" data-motion-order="1"><section className="panel"><div className="panel-head"><h3>我的待办</h3><Link href="/notifications" className="text-link">查看全部 <ArrowRight size={15}/></Link></div><PersonalTasks compact/></section>
   <section className="panel"><div className="panel-head"><div><div className="eyebrow">WORKSPACE</div><h3>项目</h3></div><Link href="/projects" className="text-link">管理项目 <ArrowRight size={15}/></Link></div>{activityError&&<p role="alert" className="error-box">{activityError}</p>}{links.length?<div className="workspace-projects">{links.slice(0,4).map(p=><Link href={p.href} className="workspace-project" key={p.id}><span className="project-symbol">{p.name.slice(0,1)}</span><span><strong>{p.name}</strong><small>{p.description}</small></span><ArrowRight size={16}/></Link>)}</div>:<Empty title={flat&&!activityView?'正在加载活动…':'目前没有项目'}/>}</section></div>,
   receivers:<NotificationBindings home/>,
  }}/>
  <div className="home-shortcuts"><Region name="home" items={{
   reviewBoard:ready&&flags.review&&flags.task_card_mode!=='simple'&&<Link href="/review-board" className="shortcut-card"><strong>审核表</strong><span>查看当前所有送审事项</span><ArrowRight size={16}/></Link>,
  }}/></div>
 </Shell>;
}
