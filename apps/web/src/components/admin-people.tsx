'use client';
import {Region} from '@/components/region';
import {useEffect,useRef,useState} from 'react';
import {UserPlus,Save,Search,Trash2,X} from 'lucide-react';
import {api,patch,post,remove} from '@/lib/api';
import {Empty,roleLabel} from '@/components/shell';
import {useDepartmentOptions} from '@/lib/use-departments';
import Link from '@/lib/tenant-navigation';
import {FeatureTagPicker} from './feature-tag-picker';

import {Pagination} from './pagination';

export function AdminPeople(){
 const departments=useDepartmentOptions(),DEPARTMENTS=departments.map(row=>row.name);
 const positionsFor=(department:string)=>department?(departments.find(row=>row.name===department)?.positions??[]):['观察员','系统管理员'];
 function changeDepartment<T extends {identity:string;org_unit:string}>(value:T,org_unit:string){
  const identity=positionsFor(org_unit).includes(value.identity)?value.identity:org_unit?'':'观察员';
  return {...value,org_unit,identity};
 }
 const [people,setPeople]=useState<any[]>([]),[page,setPage]=useState(0);
 const [peopleHasMore,setPeopleHasMore]=useState(false),[peopleLoading,setPeopleLoading]=useState(true);
 const peopleRequest=useRef({version:0});
 const [form,setForm]=useState({username:'',display_name:'',identity:'观察员',org_unit:'',tags:[] as string[]});
 const [edit,setEdit]=useState<string|null>(null),[draft,setDraft]=useState<any>(),[error,setError]=useState('');
 const [loading,setLoading]=useState(false);
 const [usernameEdited,setUsernameEdited]=useState(false);
 const [searchText,setSearchText]=useState(''),[search,setSearch]=useState('');

 const peoplePageSize=25;
 const loadPeople=async(targetPage=page)=>{
   const version=++peopleRequest.current.version;
   setPeopleLoading(true);setError('');
   try{
    const rows=await api<any[]>(`people?limit=26&offset=${targetPage*peoplePageSize}${search?'&search='+encodeURIComponent(search):''}`);
    if(version!==peopleRequest.current.version)return;
    if(!rows.length&&targetPage){setPage(targetPage-1);return;}
    setPeople(rows.slice(0,peoplePageSize));setPeopleHasMore(rows.length>peoplePageSize);
   }catch(e:any){if(version===peopleRequest.current.version)setError(e.message);}
   finally{if(version===peopleRequest.current.version)setPeopleLoading(false);}
 };
 useEffect(()=>{void loadPeople();return()=>{peopleRequest.current.version++;};},[page,search]);
 async function create(e:React.FormEvent){e.preventDefault();setLoading(true);setError('');try{await post('people',form);setForm({username:'',display_name:'',identity:'观察员',org_unit:'',tags:[] as string[]});setUsernameEdited(false);await loadPeople();}catch(e:any){setError(e.message)}finally{setLoading(false)}}
 function begin(p:any){
   const tags=Array.isArray(p.personal_tags)?p.personal_tags:typeof p.personal_tags==='string'?JSON.parse(p.personal_tags||'[]'):[];
   setEdit(p.id);setDraft({display_name:p.display_name,org_unit:p.org_unit||'',identity:p.identity||'观察员',tags});
 }
 async function save(p:any){
   setLoading(true);setError('');
   try{
     const updated=await patch<any>(`people/${p.id}`,{display_name:draft.display_name,org_unit:draft.org_unit,identity:draft.identity});
     if(p.person_id)await patch(`directory/${p.person_id}/profile-tags`,{expected_version:updated.person_version??p.person_version,tags:draft.tags});
     setEdit(null);setDraft(undefined);await loadPeople();
   }catch(e:any){setError(e.message)}finally{setLoading(false)}
 }
 async function del(p:any){
   if(!confirm(`删除账号“${p.display_name}”？删除后账号及绑定的人员档案将不再显示，历史操作记录仍保留。`))return;
   setLoading(true);setError('');
   try{await remove(`people/${p.id}`);if(edit===p.id){setEdit(null);setDraft(undefined);}await loadPeople();}
   catch(e:any){setError(e.message)}finally{setLoading(false)}
 }
 async function resetPassword(p:any){
   if(!confirm(`确定将“${p.display_name}”的密码重置为 12345 吗？重置后该账号需要重新登录。`))return;
   setLoading(true);setError('');
   try{await post(`people/${p.id}/reset-password`);alert('密码已重置为 12345');}
   catch(e:any){setError(e.message)}finally{setLoading(false)}
 }
 return <section className="panel">
 <div className="admin-people-toolbar"><h2>现有账号</h2>
  <form role="search" className="admin-people-search" onSubmit={e=>{e.preventDefault();setPage(0);setSearch(searchText.trim());}}>
   <input type="search" aria-label="搜索账号与人员" placeholder="姓名或登录用户名" value={searchText} disabled={!!edit||loading} onChange={e=>{setSearchText(e.target.value);if(!e.target.value){setPage(0);setSearch('');}}}/>
   <button className="btn btn-secondary btn-small" disabled={!!edit||loading}><Search size={15}/>搜索</button>
  </form>
 </div>
 {error&&<div className="error-box" role="alert">{error}<button type="button" className="btn btn-quiet" onClick={()=>void loadPeople()}>重试</button></div>}
    <div className="list">{!peopleLoading&&people.map(p=>edit===p.id?
      <div className="admin-person-editor" key={p.id}>
       <div className="admin-editor-top"><strong>{p.username}</strong><button className="icon-button" type="button" onClick={()=>{setEdit(null);setDraft(undefined)}}><X size={16}/></button></div>
       <div className="admin-editor-fields"><label>姓名<input value={draft.display_name} onChange={e=>setDraft({...draft,display_name:e.target.value})}/></label><label>部门<select value={draft.org_unit} onChange={e=>setDraft(changeDepartment(draft,e.target.value))}><option value="">未分部门</option>{draft.org_unit&&!DEPARTMENTS.includes(draft.org_unit)&&<option value={draft.org_unit}>{draft.org_unit}</option>}{DEPARTMENTS.map(d=><option key={d}>{d}</option>)}</select></label><label>身份<select required aria-label="职务" value={draft.identity} onChange={e=>setDraft({...draft,identity:e.target.value})}>{!draft.identity&&<option value="">请选择职务</option>}{positionsFor(draft.org_unit).map(i=><option key={i}>{i}</option>)}</select></label></div>
       <div className="admin-tag-editor"><span>标签</span><FeatureTagPicker value={draft.tags} onChange={tags=>setDraft({...draft,tags})} disabled={loading}/></div>
       <div className="button-group"><Region name="admin.people.actions" items={{
    save:<button type="button" disabled={loading} className="btn btn-secondary btn-small" onClick={()=>void save(p)}><Save size={14}/>保存</button>,
    remove:<button type="button" disabled={loading} className="btn btn-quiet btn-small danger-text" onClick={()=>void del(p)}><Trash2 size={14}/>删除</button>,
   }}/></div>
      </div>
      :<div className="list-row" key={p.id}><span className="avatar small">{p.display_name?.slice(0,1)}</span><span className="row-main"><strong>{p.person_id?<Link href={'/directory/'+p.person_id}>{p.display_name}</Link>:p.display_name}</strong><small>{p.username} · {p.org_unit||'未分部门'}</small><span className="admin-row-tags">{(Array.isArray(p.personal_tags)?p.personal_tags:[]).map((t:string)=><i key={t}>{t}</i>)}</span></span><span className="type-chip">{p.identity||roleLabel(p.role)}</span><div className="account-actions"><button type="button" className="btn btn-quiet btn-small" onClick={()=>begin(p)}>编辑</button><button type="button" className="btn btn-quiet btn-small" disabled={loading} onClick={()=>void resetPassword(p)}>重置密码</button><button type="button" className="btn btn-quiet btn-small danger-text" disabled={loading} onClick={()=>void del(p)}>删除</button></div></div>)}{peopleLoading?<p className="muted" role="status">正在加载…</p>:!people.length&&<Empty title="暂无账号"/>}<Pagination page={page} onChange={setPage} hasMore={peopleHasMore} disabled={loading||peopleLoading||!!edit||!!error}/></div>
    <div className="subsection-title">创建账号</div><p className="muted admin-password-note">新账号默认密码为 <code>12345</code>。用户名默认同姓名；实名允许重复，若登录用户名已被使用请另填用户名。</p><form className="admin-form" onSubmit={create}><input aria-label="姓名" placeholder="姓名" value={form.display_name} onChange={e=>{const name=e.target.value;setForm(current=>({...current,display_name:name,...(!usernameEdited?{username:name}: {})}));}} required/><input aria-label="登录用户名" placeholder="用户名（默认同姓名）" maxLength={80} value={form.username} onChange={e=>{const username=e.target.value;setUsernameEdited(Boolean(username));setForm(current=>({...current,username}));}}/><select value={form.org_unit} onChange={e=>setForm(changeDepartment(form,e.target.value))}><option value="">未分部门</option>{DEPARTMENTS.map(d=><option key={d}>{d}</option>)}</select><select required aria-label="职务" value={form.identity} onChange={e=>setForm({...form,identity:e.target.value})}>{!form.identity&&<option value="">请选择职务</option>}{positionsFor(form.org_unit).map(i=><option key={i}>{i}</option>)}</select><div className="admin-tag-editor"><span>特色标签（可不选）</span><FeatureTagPicker value={form.tags} disabled={loading} onChange={tags=>setForm(current=>({...current,tags}))}/></div><button className="btn btn-secondary" disabled={loading}><UserPlus size={15}/>创建账号</button></form>

 </section>;
}
