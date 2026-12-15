'use client';
import Link from '@/lib/tenant-navigation';
import {organizationItems} from '@/lib/navigation-assembly';
import {ArrowUpRight} from 'lucide-react';
import {Shell} from '@/components/shell';
import {useOrganizationRuntime} from '@/lib/organization-runtime';
import {Region} from '@/components/region';

export default function Organization(){
 const {snapshot}=useOrganizationRuntime();
 const entries=Object.fromEntries(organizationItems(snapshot).map(({id,href,icon:Icon,label,description})=>[
  id,<Link className="navigation-card" href={href}><Icon size={25}/><h2>{label}</h2><p>{description}</p><ArrowUpRight className="navigation-card-arrow" size={18}/></Link>
 ]));
 return <Shell title="党建管理"><div className="navigation-cards"><Region name="organization.home" items={entries}/></div></Shell>;
}
