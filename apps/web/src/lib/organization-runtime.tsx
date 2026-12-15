'use client';
import {withRequestTimeout} from './request-timeout';
import {createContext,useCallback,useContext,useEffect,useRef,useState,type ReactNode} from 'react';
import {guestRoute,tenantBase,tenantFetch,tenantKey,tenantLocalStorage,tenantPath,tenantPathname} from './tenant-path';
import {usePathname} from './tenant-navigation';
import type {FeatureSettings} from './features';
import type {OrganizationAppearance,PersonalAppearance} from '../../../../packages/organization-assembly/theme.cjs';

export type OrganizationBrand={
 name:string;logo_url:string|null;managed:boolean;activation_available:boolean;
 login_title:string;login_description:string;login_image_url:string|null;
};
export type Snapshot={
 revision:string;features:FeatureSettings;brand:OrganizationBrand;appearance:OrganizationAppearance;
 personal_appearance:PersonalAppearance|null;
 actor:{id:string;username:string;role:string;display_name:string;org_unit:string|null;identity?:string;permissions:Record<string,boolean>}|null;
};
declare global {
 interface Window {__orgStart?:{base:string;token:string;response:Promise<Response|null>}}
}
type AppearanceChange={appearance:OrganizationAppearance}|{personal_appearance:PersonalAppearance};
type RuntimeState={
 snapshot?:Snapshot;ready:boolean;error:string;refresh:()=>Promise<void>;
 startSession:(token:string,snapshot:Snapshot)=>void;
 applyAppearance:(actor:string,change:AppearanceChange)=>void;
};
const empty:RuntimeState={ready:true,error:'',refresh:async()=>{},startSession:()=>{},applyAppearance:()=>{}};
const context=createContext(empty);
const scopeFor=(token:string)=>tenantKey('runtime')+'\n'+token;
const pending={ready:false,error:''};
const loginUrl=()=>tenantPath('/login?next='+encodeURIComponent(tenantPathname(location.pathname)+location.search+location.hash));

export function OrganizationRuntimeProvider({children}:{children:ReactNode}){
 const pathname=usePathname();
 const [state,setState]=useState<Pick<RuntimeState,'snapshot'|'ready'|'error'>>(pending);
 const cache=useRef<{scope:string;snapshot?:Snapshot;request?:AbortController}>({scope:''});
 const install=useCallback((scope:string,snapshot:Snapshot)=>{
  cache.current.request?.abort();
  cache.current={scope,snapshot};
  setState({snapshot,ready:true,error:''});
 },[]);
 const startSession=useCallback((token:string,snapshot:Snapshot)=>{
  tenantLocalStorage.setItem('org_token',token);
  install(scopeFor(token),snapshot);
 },[install]);
 const applyAppearance=useCallback((actor:string,change:AppearanceChange)=>{
  const {scope,snapshot}=cache.current;
  if(!snapshot||snapshot.actor?.id!==actor||scope!==scopeFor(tenantLocalStorage.getItem('org_token')||''))return;
  // A PATCH returns the authoritative settings immediately. The next check obtains a new aggregate ETag.
  const next={...snapshot,...change,revision:''};
  if(!next.appearance.allow_personal)next.personal_appearance=null;
  install(scope,next);
  tenantLocalStorage.setItem('org-feature-settings',String(Date.now()));
 },[install]);
 const refresh=useCallback(async()=>{
  let token:string;
  try{token=tenantLocalStorage.getItem('org_token')||'';}
  catch{setState({ready:true,error:'请允许浏览器使用本站存储，然后重试。'});return;}
  const scope=scopeFor(token);
  cache.current.request?.abort();
  if(cache.current.scope!==scope){
   cache.current={scope};
   setState(pending);
  }
  if(!token&&!guestRoute.test(tenantPathname(location.pathname))){
   location.replace(loginUrl());
   return;
  }
  const entry=cache.current,request=new AbortController();
  entry.request=request;
  const headers=new Headers();
  if(token)headers.set('Authorization','Bearer '+token);
  if(entry.snapshot?.revision)headers.set('If-None-Match','"'+entry.snapshot.revision+'"');
  try{
   const first=window.__orgStart;
   delete window.__orgStart;
   const response=first&&first.token===token&&first.base===tenantBase()?await first.response:
    await withRequestTimeout(10000,signal=>tenantFetch('/api/organization/runtime',{headers,cache:'no-store',signal}),request.signal);
   if(request.signal.aborted)return;
   if(!response)throw Error('无法连接组织服务');
   if(response.status===304&&entry.snapshot){
    setState(current=>current.error?{snapshot:entry.snapshot,ready:true,error:''}:current);
    return;
   }
   if(response.status===401&&token){
    if(tenantLocalStorage.getItem('org_token')!==token)return;
    tenantLocalStorage.removeItem('org_token');
    entry.snapshot=undefined;
    setState(pending);
    entry.request=undefined;
    void refresh();
    return;
   }
   if(!response.ok)throw Error('无法读取组织设置');
   const snapshot=await response.json() as Snapshot;
   if(request.signal.aborted||(tenantLocalStorage.getItem('org_token')||'')!==token)return;
   if(token&&!snapshot.actor)throw Error('登录状态不可用');
   entry.snapshot=snapshot;
   setState({snapshot,ready:true,error:''});
  }catch{
   if(!request.signal.aborted)setState({snapshot:entry.snapshot,ready:true,error:'无法读取组织设置'});
  }finally{
   if(entry.request===request)entry.request=undefined;
  }
 },[]);
 useEffect(()=>{
  if(state.ready&&state.snapshot&&!state.snapshot.actor&&!guestRoute.test(pathname))location.replace(loginUrl());
 },[pathname,state]);
 useEffect(()=>{
  void refresh();
  const background=()=>{if(!document.hidden&&!cache.current.request)void refresh();};
  const names=['account-updated','org-feature-settings'];
  const storage=(e:StorageEvent)=>{
   if(e.key===null||e.key===tenantKey('org_token')||e.key===tenantKey('org-feature-settings'))void refresh();
  };
  for(const name of names)window.addEventListener(name,refresh);
  window.addEventListener('focus',background);
  const restore=(event:PageTransitionEvent)=>{if(event.persisted)void refresh();};
  window.addEventListener('pageshow',restore);
  window.addEventListener('storage',storage);
  const timer=window.setInterval(background,30000);
  return()=>{
   cache.current.request?.abort();
   cache.current.request=undefined;
   clearInterval(timer);
   window.removeEventListener('storage',storage);
   window.removeEventListener('focus',background);
   window.removeEventListener('pageshow',restore);
   for(const name of names)window.removeEventListener(name,refresh);
  };
 },[refresh]);
 if(!state.snapshot||(!state.snapshot.actor&&!guestRoute.test(pathname))){
  return <div className="organization-start" role="status">{state.error?
   <><span>{state.error}</span><button type="button" onClick={()=>{setState(pending);void refresh();}}>重试</button></>:
   <span>正在打开…</span>}</div>;
 }
 return <context.Provider value={{...state,refresh,startSession,applyAppearance}}>{children}</context.Provider>;
}
export const useOrganizationRuntime=()=>useContext(context);
