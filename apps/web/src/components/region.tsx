import {Fragment, type ReactNode} from 'react';
import {assembleRegion, type regions} from '@/lib/assembly';

export function Region({name,items}:{name:keyof typeof regions;items:Readonly<Record<string,ReactNode>>}){
 return assembleRegion(name,items).map(({id,content})=><Fragment key={id}>{content}</Fragment>);
}
