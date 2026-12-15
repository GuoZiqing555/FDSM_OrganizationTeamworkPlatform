'use client';
import Link from '@/lib/tenant-navigation';
import {usePathname} from '@/lib/tenant-navigation';
import {visibleLibraries} from '@/lib/navigation';
import {useFeatures} from '@/lib/features';
export function LibraryTabs(){
 const pathname=usePathname(),{flags,ready}=useFeatures();
 const entries=visibleLibraries(flags,ready);
 return entries.length>1?<nav className="library-tabs" aria-label="资料库分类">{entries.map(e=><Link key={e.href} href={e.href} className={pathname===e.href?'active':''} aria-current={pathname===e.href?'page':undefined}>{e.label}</Link>)}</nav>:null;
}
