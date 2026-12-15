'use client';
import Link from '@/lib/tenant-navigation';
import {ChevronRight} from 'lucide-react';
import {Shell} from '@/components/shell';
import {adminItems} from '@/lib/navigation-assembly';
import {useOrganizationBrand} from '@/lib/organization-brand';
import {useFeatures} from '@/lib/features';
export default function AdminPage(){
 const {managed}=useOrganizationBrand();
 const {flags,ready}=useFeatures();
 const entries=adminItems({managed, flags, ready});
 return <Shell title="管理设置"><div className="admin-entry-grid" data-motion-entry="collection">
  {entries.map(({id,href,label:title,description,icon:Icon})=><Link className="admin-entry panel" key={id} href={href}><Icon size={21}/><div><h2>{title}</h2><p>{description}</p></div><ChevronRight size={17}/></Link>)}
 </div></Shell>;
}
