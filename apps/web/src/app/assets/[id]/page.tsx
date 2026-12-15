'use client';
import {tenantLocalStorage,tenantFetch} from '@/lib/tenant-path';

import Link from '@/lib/tenant-navigation';
import { useEffect, useState } from 'react';
import { useParams } from '@/lib/tenant-navigation';
import { useRouter } from '@/lib/tenant-navigation';
import { ArrowLeft, Download, FileText, Link2 } from 'lucide-react';
import { api, post, remove as removeApi } from '@/lib/api';
import { Empty, Shell } from '@/components/shell';
import {Region} from '@/components/region';
import {downloadFile} from '@/components/selection';
import {PermissionButton} from '@/components/permission-settings';

import {useActor} from '@/lib/use-actor';
import {useFeatures} from '@/lib/features';

export default function AssetDetail() {
  const {flags,ready}=useFeatures();
  const { id } = useParams<{id:string}>();
  const router = useRouter();
  const [asset,setAsset] = useState<any>(null);
  const me = useActor();
  const [suggestions,setSuggestions] = useState<any[]>([]);
  const [file,setFile] = useState<File|null>(null);
  const [error,setError] = useState('');
  const load = () => api('assets/'+id).then(setAsset).catch(e => setError(e.message));
  useEffect(() => { load(); if(!tenantLocalStorage.getItem('org_token'))return; api<any[]>(`assets/${id}/suggestions`).then(setSuggestions).catch(()=>{}); }, [id]);
  async function link(s:any) { try { await post(`assets/${id}/relations`,{type:s.type,target_id:s.target_id}); load(); } catch(e:any) { setError(e.message); } }
  async function upload(e:React.FormEvent) { e.preventDefault(); if (!file) return; try { const form = new FormData(); form.append('file',file); form.append('asset_id',id); await api('assets/upload',{method:'POST',body:form}); setFile(null); load(); } catch(e:any) { setError(e.message); } }
  async function classify() { router.push(`/ai?asset=${id}`); }
  async function review(versionId:string,decision:'approved'|'rejected') { try { const comment=decision==='rejected' ? window.prompt('退回原因') || '请修改后重新提交' : ''; await post(`assets/${id}/versions/${versionId}/review`,{decision,comment}); load(); } catch(e:any) {setError(e.message);} }
  async function download() { try { const token=tenantLocalStorage.getItem('org_token'); const res=await tenantFetch(`/api/assets/${id}/download`,{headers:token?{Authorization:`Bearer ${token}`}:{ }}); if (!res.ok) throw new Error('下载失败'); const blob=await res.blob(); const url=URL.createObjectURL(blob); const a=document.createElement('a'); a.href=url; a.download=asset.title; a.click(); URL.revokeObjectURL(url); } catch(e:any) { setError(e.message); } }
  async function removeAsset() { if (!window.confirm('确定删除这个文件吗？删除后可由管理员从回收站恢复。')) return; try { await removeApi(`asset/${id}`); router.push('/assets'); } catch(e:any) { setError(e.message); } }
  const canManage=['admin','manager','teacher','secretary'].includes(me?.role??'');
  const canDelete=!!asset?.can_delete;
  const canReview=canManage&&(me?.role==='admin'||asset?.relations?.tasks?.every((task:any)=>!task.reviewer_account_id||task.reviewer_account_id===me?.id));
  const canUpload=!!asset?.can_edit;
  return <Shell title={asset?.title || '资料详情'} action={asset && <div className="button-group"><Region name="file.actions" items={{
   permissions:<PermissionButton resource="asset" id={id} restricted={asset.permissions_restricted} changed={load}/>,
   share:<button className="btn btn-quiet" onClick={()=>navigator.clipboard.writeText(location.origin+asset.share_path).catch(()=>setError("请复制当前页面地址分享"))}>复制链接</button>,
   download:<button className="btn btn-primary" onClick={download}><Download size={16}/>下载当前版本</button>,
   remove:canDelete&&<button className="btn btn-quiet danger-text" onClick={()=>void removeAsset()}>删除文件</button>,
  }}/></div>}>
    <Link href="/assets" className="back-link"><ArrowLeft size={15}/>返回文件库</Link>{error && <div className="error-box">{error}</div>}
    {asset && <><div className="detail-hero"><div><div className="eyebrow">ASSET</div><h2>{asset.title}</h2><p>文件版本与业务关联集中保存在这里。</p></div><div className="file-glyph"><FileText size={37}/></div></div><div className="two-col"><section className="panel"><div className="panel-head"><div><div className="eyebrow">VERSIONS</div><h3>文件版本</h3></div></div><div className="list">{asset.versions.map((v:any) => <div className="list-row" key={v.id}><span className="row-icon blue"><FileText size={17}/></span><span className="row-main"><button type="button" className="task-file-link" onClick={()=>{void downloadFile(`assets/${id}/versions/${v.id}/download`,v.original_filename||asset.title).catch(e=>setError(e.message));}}>版本 {v.version_no}</button><small>{v.mime} · {(Number(v.size_bytes)/1024).toFixed(1)} KB · {v.review_status} · {new Date(v.created_at).toLocaleString('zh-CN')}</small>{v.review_comment && <small>审核意见：{v.review_comment}</small>}</span>{canReview && v.review_status === 'submitted' && <div className="button-group"><button className="btn btn-small btn-secondary" onClick={()=>review(v.id,'approved')}>通过</button><button className="btn btn-small btn-quiet" onClick={()=>review(v.id,'rejected')}>退回</button></div>}</div>)}</div>{canUpload&&<form className="version-form" onSubmit={upload}><label>上传新版本<input type="file" onChange={e => setFile(e.target.files?.[0] || null)}/></label><button className="btn btn-secondary" disabled={!file}>保存新版本</button></form>}</section><section className="panel"><div className="panel-head"><div><div className="eyebrow">RELATIONS</div><h3>自动归档建议</h3></div><Link2 size={19}/></div>{suggestions.length ? <div className="list">{suggestions.map((s:any,i:number) => <div className="list-row" key={i}><span className="row-main"><strong>{s.label}</strong><small>{s.reason}</small></span>{canManage&&<button className="btn btn-small btn-secondary" onClick={() => link(s)}>直接关联</button>}</div>)}</div> : <Empty title="暂无匹配建议">文件仍安全保存在资料库，可稍后手工整理。</Empty>}{ready&&flags.ai&&canManage&&suggestions.length > 0 && <button className="btn btn-primary" onClick={classify}>生成逐条归档建议</button>}<div className="relation-count">已关联：{asset.relations.projects.length} 项目 · {asset.relations.events.length} 活动 · {asset.relations.tasks.length} 任务</div></section></div></>}
  </Shell>;
}
