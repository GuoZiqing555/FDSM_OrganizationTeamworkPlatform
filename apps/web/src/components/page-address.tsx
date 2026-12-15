import Link from '@/lib/tenant-navigation';
import {Fragment} from 'react';
import {Crumb} from '@/lib/navigation';
export function PageAddress({items,className='page-address'}:{items:Crumb[];className?:string}){
 return <nav className={className} aria-label="当前位置">{items.map((item,i)=><Fragment key={`${item.href}-${i}`}>{i>0&&<span aria-hidden="true">›</span>}<Link href={item.href} aria-current={i===items.length-1?'page':undefined}>{item.label}</Link></Fragment>)}</nav>;
}
