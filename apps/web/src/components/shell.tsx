'use client';
import {tenantLocalStorage,tenantPath,tenantSessionStorage} from '@/lib/tenant-path';

import { useEffect, useState, useId, useRef, type Ref } from 'react';
import { usePathname } from '@/lib/tenant-navigation';
import dynamic from 'next/dynamic';
import Link from '@/lib/tenant-navigation';
import {LogOut, Menu, X} from 'lucide-react';
import { api, post } from '@/lib/api';
import {activeNavigation,pageCrumbs,Crumb} from '@/lib/navigation';
import {sidebarItems} from '@/lib/navigation-assembly';
import {pageFeature} from '@/lib/assembly';
import {PageAddress} from './page-address';
import {roleIdentity} from '@/lib/identities';
import {useFeatures} from '@/lib/features';
import {useActor} from '@/lib/use-actor';
import {useOrganizationBrand} from '@/lib/organization-brand';
import {Region} from './region';
import {PhoneShell,usePhone} from '@/lib/phone';
import {PhoneBar,PhoneNavigation} from './phone/navigation';

const AssistantDock=dynamic(()=>import('./assistant-dock').then(module=>module.AssistantDock),{ssr:false});


let recordedSlot=-1, nextActivityAttempt=0, recordingActivity=false;
function reportActivity(event:Event){
  if(!event.isTrusted||document.visibilityState!=='visible'||recordingActivity)return;
  const now=Date.now(),slot=Math.floor(now/900000);
  if(slot===recordedSlot||now<nextActivityAttempt)return;
  recordingActivity=true;
  nextActivityAttempt=now+60000;
  void post('activity/foreground').then(()=>{recordedSlot=slot;}).catch(()=>{}).finally(()=>{recordingActivity=false;});
}

export function Shell({ children, title, action, header='page', breadcrumbs, className='',contentRef }: { children: React.ReactNode; title: string; action?: React.ReactNode; header?:'page'|'project'|'none'; breadcrumbs?:Crumb[]; className?:string; contentRef?:Ref<HTMLDivElement> }) {
  const pathname = usePathname();
  const publicWorkspace=/^\/public\/projects\/[^/]+$/.test(pathname);
  const brand=useOrganizationBrand();
  const {flags,ready} = useFeatures();
  const feature = pageFeature(pathname);
  const featureUnavailable = feature && (!ready || !flags[feature]);
  const documentMode=/^\/documents\/[^/]+$/.test(pathname)||className==='shared-document-editor';
  const [editorNavOpen,setEditorNavOpen]=useState(false);
  useEffect(()=>setEditorNavOpen(false),[pathname]);
  const me=useActor();
  const phone=usePhone()&&!documentMode&&!publicWorkspace;
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [mobileOpen, setMobileOpen] = useState(false);
  const sidebarId=useId(),menu=useRef<HTMLButtonElement>(null);
  function dismissMenu(){
    setMobileOpen(false);
    menu.current?.focus({preventScroll:true});
  }
  useEffect(()=>{
    if(!mobileOpen)return;
    if(phone){setMobileOpen(false);return;}
    const narrow=window.matchMedia('(max-width: 780px)');
    const resize=()=>{if(!narrow.matches)setMobileOpen(false);};
    const escape=(event:KeyboardEvent)=>{
      if(event.key!=='Escape'||event.defaultPrevented)return;
      dismissMenu();
    };
    resize();
    narrow.addEventListener('change',resize);
    document.addEventListener('keydown',escape);
    return ()=>{
      narrow.removeEventListener('change',resize);
      document.removeEventListener('keydown',escape);
    };
  },[mobileOpen,phone]);
  useEffect(()=>{
    if(!me?.id)return;
    const events=['pointerdown','keydown','wheel'];
    for(const type of events)window.addEventListener(type,reportActivity,{passive:true,capture:true});
    return()=>{for(const type of events)window.removeEventListener(type,reportActivity,true);};
  },[me?.id]);
  useEffect(() => {
    if(publicWorkspace)return;
    if(!me?.id)return;
    const refreshUnread=()=>api<{count:number}>('notifications/unread-count').then(value=>setUnreadNotifications(value.count||0)).catch(() => {});
    refreshUnread();
    window.addEventListener('review-updated',refreshUnread);
    const unreadTimer=window.setInterval(refreshUnread,30000);
    return ()=>{window.clearInterval(unreadTimer);window.removeEventListener('review-updated',refreshUnread);};
  }, [me?.id,publicWorkspace]);
  const active=activeNavigation(pathname);
  const canUseAi=ready&&flags.ai&&['admin','manager','teacher','secretary','staff'].includes(me?.role??'');
  const visibleNav=sidebarItems({managed:brand.managed, flags, ready});
  const logout=() => {tenantLocalStorage.removeItem('org_token'); tenantSessionStorage.removeItem('ai_conversation_id'); location.href=tenantPath('/login'); };
  const crumbs=(breadcrumbs||pageCrumbs(pathname,title)).map(item=>brand.managed&&item.href==='/organization'?{...item,label:'组织管理'}:item);
  const floatingAssistant=!!me&&canUseAi&&pathname!=='/ai';
  const heading=brand.managed&&pathname==='/organization'?'组织管理':title;
  if(publicWorkspace)return <div className={`app-shell public-workspace ${className}`}>
    <aside className="sidebar"><div className="brand"><div className="brand-mark">{brand.logo_url?<img src={tenantPath(brand.logo_url)} alt="组织标志"/>:brand.name.slice(0,1)}</div><div><strong>{brand.name}</strong><span>公开分享</span></div></div></aside>
    <main className="main-area">{header==='page'&&<><PageAddress items={breadcrumbs||[{label:'公开分享',href:pathname}]}/><header className="page-header"><h1>{title}</h1></header></>}<div className="page-content" ref={contentRef}>{children}</div></main>
  </div>;
  return <PhoneShell.Provider value={phone}><div data-phone={phone||undefined} data-phone-bar={phone&&header==='page'||undefined}
    data-assistant-dock={floatingAssistant||undefined} data-page-header={!phone&&header!=='none'||undefined} className={`app-shell ${className} ${documentMode?'document-workspace':''} ${documentMode&&!editorNavOpen?'document-nav-collapsed':''}`}>
    {phone?<PhoneNavigation items={visibleNav} active={active} unread={unreadNotifications} logout={logout}/>:<>
    <button className="document-nav-toggle" hidden={!documentMode} aria-label={editorNavOpen?'收起导航':'展开导航'} aria-expanded={editorNavOpen} onClick={()=>setEditorNavOpen(!editorNavOpen)}>{editorNavOpen?<X size={18}/>:<Menu size={18}/>}</button>
    <button ref={menu} className="mobile-menu" aria-controls={sidebarId} aria-expanded={mobileOpen} onClick={() => setMobileOpen(!mobileOpen)} aria-label={mobileOpen?'关闭导航':'打开导航'}>{mobileOpen ? <X size={22} /> : <Menu size={22} />}</button>
    {!documentMode&&<div aria-hidden="true" className="mobile-scrim" onClick={dismissMenu}/>}
    <aside id={sidebarId} className={`sidebar ${mobileOpen ? 'is-open' : ''}`}>
      <div className="brand"><div className="brand-mark">{brand.logo_url?<img src={tenantPath(brand.logo_url)} alt="组织标志"/>:brand.name.slice(0,1)}</div><div><strong>{brand.name}</strong><span>ORGANIZATION OS</span></div></div>
      <div className="sidebar-label">工作空间</div>
      <nav aria-label="主导航">{visibleNav.map(({ id,href, label, icon: Icon }) => <Link onClick={() => setMobileOpen(false)} key={id} href={href} aria-current={active===href?'page':undefined} className={`nav-link ${active===href ? 'active' : ''}`}><Icon size={18}/><span>{label}</span>{href==='/notifications'&&unreadNotifications>0&&<i className="nav-unread-dot" aria-label={`${unreadNotifications} 条未读通知`}/>}</Link>)}</nav>
      <div className="sidebar-spacer" />
      <div className="sidebar-user"><Link href={me?"/settings":"/login?next="+encodeURIComponent(pathname)} className="sidebar-account" title="打开账户管理" onClick={()=>setMobileOpen(false)}><div className="avatar">{me?.display_name?.slice(0,1) || '·'}</div><div className="user-copy"><strong>{me?.display_name || '未登录'}</strong><span>{me?.identity||roleLabel(me?.role||'')}</span></div></Link><button type="button" className="icon-button" title="退出登录" aria-label="退出登录" onClick={logout}><LogOut size={17}/></button></div>
    </aside></>}
    {phone&&header==='page'&&<PhoneBar title={heading} home={pathname==='/'} crumbs={crumbs}/>}
    <main inert={mobileOpen} className="main-area">{header==='page'&&<>{!phone&&<PageAddress items={crumbs}/>}<header className="page-header" data-motion-entry="page">{!phone&&<h1>{heading}</h1>}{action && !featureUnavailable && <div className="header-action">{action}</div>}</header></>}<div className="page-content" ref={contentRef}>{featureUnavailable?<Empty title={ready?'此功能已由管理员关闭':'正在读取功能设置…'}/>:children}</div></main>{me&&<Region name="site.docks" items={{assistant:floatingAssistant&&<AssistantDock/>}}/>}
  </div></PhoneShell.Provider>;
}

export function Empty({ title, children }: { title: string; children?: React.ReactNode }) {
  return <div className="empty"><div className="empty-icon">◎</div><strong>{title}</strong>{children && <p>{children}</p>}</div>;
}

const statusNames:Record<string,string>={reviewed:'待执行',partially_reviewed:'部分已审核',superseded:'已满足',planning:'筹备中',active:'进行中',completed:'已完成',archived:'已归档',planned:'待开始',partial:'部分就绪',todo:'待处理',in_progress:'执行中',in_review:'待审核',changes_requested:'已退回',done:'已完成',not_needed:'暂不考虑',unfilled:'待确定',filled:'已确定',pending:'待审核',accepted:'已接受',rejected:'已拒绝',conflicted:'有冲突',deferred:'暂存',cancelled:'已取消'};
export const statusLabel=(value:string)=>statusNames[value]||value;
export const roleLabel=roleIdentity;

export function Status({ value }: { value: string }) {
  return <span className={`status status-${value}`}>{statusLabel(value)}</span>;
}
