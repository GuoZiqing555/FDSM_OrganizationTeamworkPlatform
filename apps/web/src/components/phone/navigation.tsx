'use client';
import {useEffect,useRef,useState} from 'react';
import {ChevronLeft,ChevronRight,LayoutGrid,LogOut,X} from 'lucide-react';
import Link from '@/lib/tenant-navigation';
import {phoneItems,type sidebarItems} from '@/lib/navigation-assembly';
import type {Crumb} from '@/lib/navigation';
import {useOrganizationBrand} from '@/lib/organization-brand';
import {useActor} from '@/lib/use-actor';
import {Region} from '../region';
import {SheetHandle} from './controls';

type Items=ReturnType<typeof sidebarItems>;

export function PhoneBar({title,crumbs,home}:{title:string;crumbs:Crumb[];home:boolean}){
 const parent=crumbs.at(-2);
 const me=useActor(),brand=useOrganizationBrand();
 return <header className="phone-bar">
  {parent&&<Link className="phone-back" href={parent.href} aria-label={'返回'+parent.label}><ChevronLeft/></Link>}
  <h1>{home?brand.name:title}</h1>
  <Link className="phone-avatar" href="/settings" aria-label="账号设置">{me?.display_name?.slice(0,1)||'我'}</Link>
 </header>;
}

export function PhoneNavigation({items,active,unread,logout}:{items:Items;active:string;unread:number;logout:()=>void}){
 const {tabs,more}=phoneItems(items);
 const me=useActor(),brand=useOrganizationBrand();
 const [open,setOpen]=useState(false);
 const dialog=useRef<HTMLDialogElement>(null);
 const close=()=>setOpen(false);
 useEffect(()=>{
  const el=dialog.current!;
  if(!open)return;
  el.showModal();
  return ()=>el.close();
 },[open]);
 function entry({id,href,label,phoneTab,unread:badge,icon:Icon}:Items[number],tab=false){
  return <Link key={id} href={href} onClick={close} aria-current={href===active?'page':undefined}>
   <span><Icon size={22} strokeWidth={1.85}/>{badge&&unread>0&&<b aria-label={unread+' 条未读通知'}>{unread>99?'99+':unread}</b>}</span>
   {tab?phoneTab:label}
  </Link>;
 }
 return <>
  <nav className="phone-tabs" aria-label="主导航">
   {tabs.map(item=>entry(item,true))}
   <button onClick={()=>setOpen(true)} aria-haspopup="dialog" aria-expanded={open}
    aria-current={more.some(item=>item.href===active)?'page':undefined}>
    <span><LayoutGrid size={22} strokeWidth={1.85}/></span>更多
   </button>
  </nav>
  <dialog ref={dialog} className="phone-more" onCancel={close} aria-label="更多功能"
   onClick={event=>{if(event.target===event.currentTarget)close();}}>
   <SheetHandle close={close}/>
   <div>
    <header><strong>更多功能</strong><button onClick={close} aria-label="关闭"><X size={21}/></button></header>
    <Region name="phone.more" items={{
     account:<Link className="phone-user" href="/settings" onClick={close}>
      <span className="phone-avatar">{me?.display_name?.slice(0,1)}</span>
      <span><strong>{me?.display_name}</strong><small>{brand.name}</small></span><ChevronRight size={18}/>
     </Link>,
     applications:<nav aria-label="其他应用">{more.map(item=>entry(item))}</nav>,
     logout:<button className="phone-logout" onClick={logout}><LogOut size={17}/>退出登录</button>,
    }}/>
   </div>
  </dialog>
 </>;
}
