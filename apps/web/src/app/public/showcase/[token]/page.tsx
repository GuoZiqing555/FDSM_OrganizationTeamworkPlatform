import type {Metadata} from 'next';
import {ShowcasePublicationView} from '@/components/organization-showcase-view';

export const metadata:Metadata={title:'组织宣传页',robots:{index:false,follow:false},referrer:'no-referrer'};

export default async function PublicShowcasePage({params}:{params:Promise<{token:string}>}){
 const {token}=await params;
 return <ShowcasePublicationView token={token}/>;
}
