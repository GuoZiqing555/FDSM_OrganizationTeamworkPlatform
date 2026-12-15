'use client';
import {FilterToggle} from '@/components/phone/controls';
import {Region} from '@/components/region';
import {tenantPath} from '@/lib/tenant-path';

import Link from '@/lib/tenant-navigation';
import { useEffect, useRef, useState } from 'react';
import { FileSpreadsheet, FileText, Filter, Plus, Search, ClipboardList } from 'lucide-react';
import {Pagination} from '@/components/pagination';
import { Shell } from '@/components/shell';
import { api, post, patch, remove } from '@/lib/api';
import {EditableSheetCopyButton} from '@/components/editable-sheet-copy';
import {useFeatures} from '@/lib/features';
import {useActor} from '@/lib/use-actor';
import {PermissionButton} from '@/components/permission-settings';
import {documentTypes} from '@/lib/assembly';

type DocRow = { can_edit?:boolean;can_copy?:boolean;can_delete?:boolean;can_manage_permissions?:boolean;permissions_restricted?:boolean; id: string; title: string; kind: string; project_name?: string; task_name?: string; creator_name?: string; created_at: string; updated_at: string; response_count?: number };
const kindLabel: Record<string, string> = Object.fromEntries(Object.entries(documentTypes).map(([kind,type])=>[kind,type.label]));
const kindIcon: Record<string, any> = { word: FileText, sheet: FileSpreadsheet, survey: ClipboardList };

export default function DocumentsPage() {
  const {ready,flags}=useFeatures(),flat=flags.workspace_mode==='two_level';
  const [event,setEvent]=useState(''),[events,setEvents]=useState<{id:string;name:string}[]>([]);
  const actor=useActor(),canEdit=!!actor&&!['guest','leader'].includes(actor.role),request=useRef(0);
  const [rows, setRows] = useState<DocRow[]>([]), [loading, setLoading] = useState(true), [error, setError] = useState('');
  const [search, setSearch] = useState(''), [kind, setKind] = useState(''), [project, setProject] = useState(''), [creator, setCreator] = useState(''), [from, setFrom] = useState(''), [to, setTo] = useState('');
  const [projects, setProjects] = useState<any[]>([]), [people, setPeople] = useState<any[]>([]);
  const [creating, setCreating] = useState<string | null>(null), [title, setTitle] = useState(''),[busy,setBusy]=useState(false),[page,setPage]=useState(0),[total,setTotal]=useState(0);
  const load = () => { const sequence=++request.current;setLoading(true); const query = new URLSearchParams({limit:'30',offset:String(page*30)}); if (search) query.set('search', search); if (kind) query.set('kind', kind); if (ready&&!flat&&project) query.set('project', project); if(ready&&flat&&event)query.set('event',event); if (creator) query.set('creator', creator); if (from) query.set('from', from); if (to) query.set('to', to); void api<any>('documents?' + query.toString()).then(value => {if(sequence!==request.current)return;if(page>0&&page>=Math.max(1,Math.ceil(value.total/30))){setPage(Math.max(0,Math.ceil(value.total/30)-1));return;}setRows(value.items || []);setTotal(value.total);setProjects(value.filters.projects);setEvents(value.filters.events??[]);setPeople(value.filters.creators);setError('');}).catch(cause => {if(sequence===request.current)setError(cause.message);}).finally(() => {if(sequence===request.current)setLoading(false);}); };
  useEffect(() => {const timer=setTimeout(load,250);return()=>{clearTimeout(timer);request.current++;};}, [kind, project,event,ready,flat,creator,from,to,search,page]);
  useEffect(()=>setPage(0),[kind,project,event,flat,creator,from,to,search]);
  const create = async () => { if (!creating || !title.trim()||busy) return;setBusy(true); try { const result = await post<{ id: string }>('documents', { kind: creating, title: title.trim() }); location.href = tenantPath('/documents/' + result.id); } catch (cause: any) { setError(cause.message); }finally{setBusy(false);} };
  const rename=async(row:DocRow)=>{const name=window.prompt('文档名称',row.title);if(!name?.trim()||name===row.title)return;try{await patch('documents/'+row.id,{title:name.trim()});load();}catch(e:any){setError(e.message);}};
  const deleteDoc=async(row:DocRow)=>{if(!window.confirm('确定删除“'+row.title+'”？'))return;try{await remove('documents/'+row.id);load();}catch(e:any){setError(e.message);}};
  return <Shell title="在线文档"><section className="documents-page">
    <div className="documents-create-row"><Region name="document.list.actions" items={Object.fromEntries(
     Object.entries(documentTypes).map(([kind,type])=>[kind,<button className={kind==='word'?'btn btn-primary':'btn btn-secondary'} type="button" disabled={!canEdit} onClick={()=>{setCreating(kind);setTitle('');}}><Plus size={16}/>新建{type.label}</button>])
    )}/></div>
    <div className="documents-filters" data-filter-panel><FilterToggle values={[event,kind,project,creator,from,to]}/><label className="documents-search"><Search size={15} /><input value={search} onChange={event => setSearch(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') load(); }} placeholder="搜索文档名称" /></label><label><Filter size={14} /><select value={kind} onChange={event => setKind(event.target.value)}><option value="">全部类型</option>{Object.entries(kindLabel).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>{ready&&flat&&<label>所属活动<select value={event} onChange={e=>setEvent(e.target.value)}><option value="">全部活动</option>{events.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}{ready&&!flat&&<label>所属项目<select value={project} onChange={event => setProject(event.target.value)}><option value="">全部项目</option>{projects.map(item => <option key={item.id} value={item.id}>{item.name || item.title}</option>)}</select></label>}<label>创建人<select value={creator} onChange={event => setCreator(event.target.value)}><option value="">全部创建人</option>{people.map(item => <option key={item.account_id || item.id} value={item.account_id || item.id}>{item.display_name}</option>)}</select></label><label>创建时间<input type="date" value={from} onChange={event => setFrom(event.target.value)} /></label><span>至</span><input aria-label="结束日期" type="date" value={to} onChange={event => setTo(event.target.value)} /><button type="button" className="btn btn-quiet" onClick={load}>筛选</button></div>
    {error && <p className="error-box">{error}</p>}{loading ? <p className="muted">正在加载文档…</p> : <div className="document-list">{rows.map(row => { const Icon = kindIcon[row.kind] || FileText; return <article className="document-card" key={row.id}><span className={'document-kind document-kind-' + row.kind}><Icon size={20} /></span><span className="document-card-copy"><Link href={'/documents/'+row.id}><strong>{row.title}</strong></Link><small>{kindLabel[row.kind]} · {row.creator_name || '未知创建人'} · {new Date(row.updated_at).toLocaleString('zh-CN')}</small>{(row.project_name || row.task_name) && <small>{row.project_name || ''}{row.task_name ? ' · ' + row.task_name : ''}</small>}</span>{row.kind === 'survey' && <em>{row.response_count || 0} 份回答</em>}<div className="document-list-actions"><Region name="document.record.actions" items={{
   permissions:<PermissionButton resource="document" id={row.id} restricted={row.permissions_restricted} changed={load}/>,
   rename:row.can_edit&&<button className="btn btn-quiet" onClick={()=>void rename(row)}>改名</button>,
   copy:row.can_copy&&<EditableSheetCopyButton id={row.id} kind={row.kind as any}/>,
   remove:row.can_delete&&<button className="btn btn-quiet" onClick={()=>void deleteDoc(row)}>删除</button>,
  }}/></div></article>; })}{!rows.length && <div className="empty"><strong>还没有在线文档</strong><p>从上方选择一种类型开始协作。</p></div>}</div>}
  <Pagination page={page} onChange={setPage} total={total} pageSize={30} disabled={loading||busy}/></section>{creating && <div className="modal-backdrop" role="presentation" onMouseDown={event => { if (event.currentTarget === event.target) setCreating(null); }}><div className="documents-create-dialog"><h2>新建{kindLabel[creating]}</h2>{error&&<p className="error-box">{error}</p>}<label>文档名称<input autoFocus maxLength={120} value={title} onChange={event => setTitle(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') void create(); }} /></label><div><button type="button" className="btn btn-quiet" onClick={() => setCreating(null)}>取消</button><button type="button" className="btn btn-primary" disabled={!title.trim()||busy} onClick={() => void create()}>创建并打开</button></div></div></div>}</Shell>;
}
