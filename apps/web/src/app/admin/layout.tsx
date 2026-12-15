'use client';

import type {ReactNode} from 'react';
import {Empty,Shell} from '@/components/shell';
import {adminSections,adminAccess} from '@/lib/admin-sections';
import {useOrganizationRuntime} from '@/lib/organization-runtime';
import {usePathname} from '@/lib/tenant-navigation';

export default function AdminLayout({children}:{children:ReactNode}){
 const {snapshot,error}=useOrganizationRuntime();
 const section=usePathname().split('/')[2];
 const entry=adminSections.find(item=>item.key===section);
 const blocked=!snapshot?error||'正在读取管理设置…':
  adminAccess(section,snapshot.actor?.role,{managed:snapshot.brand.managed,flags:snapshot.features,ready:true});
 if(blocked)return <Shell title={entry?.title??'管理设置'}><Empty title={blocked}/></Shell>;
 return children;
}
