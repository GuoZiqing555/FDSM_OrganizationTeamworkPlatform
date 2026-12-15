'use client';

import Link from '@/lib/tenant-navigation';
import { useEffect, useState } from 'react';
import { useRouter } from '@/lib/tenant-navigation';
import { FileUp, Plus, Users } from 'lucide-react';
import { api, post } from '@/lib/api';
import { Empty, Shell } from '@/components/shell';

export default function PeoplePage() {
  const router=useRouter();
  const [people,setPeople]=useState<any[]>([]);
  const [file,setFile]=useState<File|null>(null);
  const [name,setName]=useState('');
  const [org,setOrg]=useState('');
  const [error,setError]=useState('');
  const load=()=>api<any[]>('people/profiles').then(setPeople).catch(e=>setError(e.message));
  useEffect(()=>{load();},[]);
  async function importFile(e:React.FormEvent) {e.preventDefault();if(!file)return;try{const form=new FormData();form.append('file',file);const result=await api<any>('people/import',{method:'POST',body:form});router.push(`/proposals/${result.proposal_id}`);}catch(e:any){setError(e.message);}}
  async function create(e:React.FormEvent) {e.preventDefault();try{await post('people/profiles',{display_name:name,org_unit:org||null});setName('');setOrg('');load();}catch(e:any){setError(e.message);}}
  return <Shell title="人员">
    {error && <div className="error-box">{error}</div>}
    <div className="section-intro">人员档案可以先存在，后续再关联登录账号。Excel 名单先生成逐条建议，同名人员不会仅凭姓名自动合并。</div>
    <div className="two-col asset-layout"><section className="panel"><div className="panel-head"><div><div className="eyebrow">PROFILES</div><h3>人员档案</h3></div><Users size={19}/></div>{people.length?<div className="list">{people.map(p=><Link href={`/people/${p.id}`} className="list-row" key={p.id}><span className="avatar small">{p.display_name.slice(0,1)}</span><span className="row-main"><strong>{p.display_name}</strong><small>{p.org_unit||'部门待定'} · {p.account_id?'已关联账号':'未开通账号'}</small></span></Link>)}</div>:<Empty title="尚无人员档案">可手工添加，也可导入 Excel 名单。</Empty>}</section><div className="stack"><section className="panel"><div className="eyebrow">SPREADSHEET IMPORT</div><h3>导入人员 Excel</h3><p className="muted">支持“姓名、学号、部门、标签”列。导入只生成待审核的档案变更，不会自动开通登录账号。</p><form onSubmit={importFile}><label className="dropzone compact"><input type="file" accept=".xlsx" onChange={e=>setFile(e.target.files?.[0]||null)}/><FileUp size={30}/><strong>{file?.name||'选择 XLSX 文件'}</strong></label><button className="btn btn-primary wide" disabled={!file}>生成导入建议</button></form></section><section className="panel"><div className="eyebrow">MANUAL</div><h3>手工添加档案</h3><form className="form-stack" onSubmit={create}><input placeholder="姓名" value={name} onChange={e=>setName(e.target.value)} required/><input placeholder="部门（可选）" value={org} onChange={e=>setOrg(e.target.value)}/><button className="btn btn-secondary"><Plus size={16}/>添加人员</button></form></section></div></div>
  </Shell>;
}
