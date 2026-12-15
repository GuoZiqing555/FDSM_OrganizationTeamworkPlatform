'use client';

import NextLink from 'next/link';
import {usePathname as useNextPathname,useRouter as useNextRouter} from 'next/navigation';
import {useMemo,useSyncExternalStore,type ComponentProps} from 'react';
import {tenantBase,tenantPath,tenantPathname} from './tenant-path';

const subscribe=()=>()=>{};
export function useTenantBase(){
 return useSyncExternalStore(subscribe,()=>tenantBase(),()=>'');
}
export default function Link({href,...props}:ComponentProps<typeof NextLink>){
 const base=useTenantBase();
 const url=typeof href==='string'?tenantPath(href,base):{...href,pathname:href.pathname?tenantPath(href.pathname,base):href.pathname};
 return <NextLink {...props} href={url}/>;
}
export function usePathname(){return tenantPathname(useNextPathname()??'/');}
export function useRouter(){
 const router=useNextRouter();
 return useMemo(()=>({...router,
  push:(href:string,options?:Parameters<typeof router.push>[1])=>router.push(tenantPath(href),options),
  replace:(href:string,options?:Parameters<typeof router.replace>[1])=>router.replace(tenantPath(href),options),
  prefetch:(href:string,options?:Parameters<typeof router.prefetch>[1])=>router.prefetch(tenantPath(href),options),
 }),[router]);
}
export {useParams,useSearchParams} from 'next/navigation';
