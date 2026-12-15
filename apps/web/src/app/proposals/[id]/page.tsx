'use client';
import Link from '@/lib/tenant-navigation';
import {useEffect,useState} from 'react';
import {useParams} from '@/lib/tenant-navigation';
import {Shell} from '@/components/shell';
import {ProposalReview} from '@/components/proposal-review';
import {api} from '@/lib/api';
export default function ProposalDetail(){
 const {id}=useParams<{id:string}>();const [source,setSource]=useState<any>(null);
 useEffect(()=>{api(`proposals/${id}`).then(p=>api(`sources/${p.source_id}`)).then(setSource).catch(()=>{});},[id]);
 return <Shell title="确认修改" action={<Link className="text-link" href="/proposals">返回审批队列</Link>}>
  <ProposalReview id={id}/>
  {source&&<details className="panel"><summary>原始资料</summary><div className="source-lines">{source.paragraphs?.map((p:any)=><p key={p.anchor}>{p.text}</p>)}</div></details>}
 </Shell>;
}
