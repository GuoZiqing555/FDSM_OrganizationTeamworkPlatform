import './globals.css';
import './online-documents.css';
import './sheet-editor.css';
import './document-workspace.css';
import './assistant-upgrade.css';
import './compact-management.css';
import './review-picker.css';
import './storage-management.css';
import './reminders.css';
import './material-organization.css';
import './permission-interface.css';
import './task-states.css';
import './motion.css';
import './organization-theme.css';
import './responsive.css';
import './phone.css';
import {ThemeProvider} from '@/lib/organization-theme';
import {tenantPrefix,guestRoute} from '@/lib/tenant-path';
import type { Metadata, Viewport } from 'next';
import { UploadQueueProvider } from '@/components/upload-queue';
import { OrganizationRuntimeProvider } from '@/lib/organization-runtime';

export const metadata: Metadata = { title: '我的党建', description: '让组织工作自然发生，让重要信息持续可追溯' };
export const viewport: Viewport = {
  width: 'device-width', initialScale: 1, viewportFit: 'cover', interactiveWidget: 'resizes-content',
};

// Run before the Next bundles. The runtime provider consumes this request once.
const startup=`(()=>{
 const base=location.pathname.match(${tenantPrefix})?.[0]||'';
 const path=location.pathname.slice(base.length)||'/';
 let token;
 try{token=localStorage.getItem((base?base.slice(1)+':':'')+'org_token')||'';}catch{return;}
 if(!token&&!${guestRoute}.test(path)){
   location.replace(base+'/login?next='+encodeURIComponent(path+location.search+location.hash));
   return;
 }
 const controller=new AbortController();
 const timer=setTimeout(()=>controller.abort(),10000);
 const response=fetch(base+'/api/organization/runtime',{
   cache:'no-store',signal:controller.signal,headers:token?{Authorization:'Bearer '+token}:{}
 }).then(async result=>{
   if(result.ok&&path==='/login'){
     const {brand}=await result.clone().json();
     if(brand.login_image_url){
       const image=new Image();
       image.fetchPriority='high';
       image.src=base+brand.login_image_url;
     }
   }
   return result;
 }).catch(()=>null).finally(()=>clearTimeout(timer));
 window.__orgStart={base,token,response};
})()`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="zh-CN" data-motion="off"><head><script dangerouslySetInnerHTML={{__html:startup}}/></head>
    <body><OrganizationRuntimeProvider><ThemeProvider><UploadQueueProvider>{children}</UploadQueueProvider></ThemeProvider></OrganizationRuntimeProvider></body></html>;
}
