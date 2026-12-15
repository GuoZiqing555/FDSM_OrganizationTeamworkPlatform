'use client';
import Link from '@/lib/tenant-navigation';
import {ArrowUpRight} from 'lucide-react';
import {Shell} from '@/components/shell';

import {visibleLibraries} from '@/lib/navigation';
import {useFeatures} from '@/lib/features';
import {catalogIcon} from '@/lib/catalog-icons';

export default function Library() {
  const {flags,ready} = useFeatures();
  return <Shell title="资料库">
    <div className="navigation-cards">
      {visibleLibraries(flags,ready).map(entry => {
        const Icon = catalogIcon(entry.icon);
        return <Link className="navigation-card" href={entry.href} key={entry.id}>
          <Icon size={25}/><h2>{entry.label}</h2><p>{entry.description}</p>
          <ArrowUpRight className="navigation-card-arrow" size={18}/>
        </Link>;
      })}
    </div>
  </Shell>;
}
