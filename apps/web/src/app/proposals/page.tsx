'use client';

import Link from '@/lib/tenant-navigation';
import { useEffect, useState } from 'react';
import { ArrowRight, FilePlus2, Inbox } from 'lucide-react';
import { api } from '@/lib/api';
import { Empty, Shell, Status } from '@/components/shell';

export default function Proposals() {
  const [items,setItems] = useState<any[]>([]);
  const [error,setError] = useState('');
  useEffect(() => { api<any[]>('proposals').then(setItems).catch(e => setError(e.message)); }, []);
  return <Shell title="审批队列" action={<Link href="/proposals/new" className="btn btn-primary"><FilePlus2 size={17}/>导入纪要</Link>}>
    {error && <div className="error-box">{error}</div>}
    <section className="panel">{items.length ? <div className="list">{items.map(p => <Link href={`/proposals/${p.id}`} className="list-row roomy" key={p.id}><span className="row-icon purple"><Inbox size={19}/></span><span className="row-main"><strong>{p.title}</strong>{Number(p.pending_count)>0&&<small>{p.pending_count} 项待审核</small>}</span><Status value={p.status}/><ArrowRight size={17}/></Link>)}</div> : <Empty title="暂无待审核内容"/>}</section>
  </Shell>;
}
