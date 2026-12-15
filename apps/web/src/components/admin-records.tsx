'use client';

import {useEffect,useRef,useState} from 'react';
import {CalendarDays,ClipboardList,File,FileText,Folder,Images,RotateCcw,Trash2,UserRound} from 'lucide-react';
import {api,post} from '@/lib/api';
import {Empty} from './shell';
import {Pagination} from './pagination';
import {Overlay} from './workspace-ui';

const types={
 project:{label:'项目',icon:Folder},event:{label:'活动',icon:CalendarDays},task:{label:'任务',icon:ClipboardList},
 asset:{label:'文件',icon:File},document:{label:'在线文档',icon:FileText},account:{label:'账号',icon:UserRound},
 media:{label:'图库记录',icon:Images},
};
type EntryKey={type:keyof typeof types;id:string;day:string};
type Entry=EntryKey&{label:string;deleted_at:string;size_bytes:number|null};
type Action='restore'|'purge';
const key=(row:Pick<EntryKey,'type'|'id'>)=>row.type+':'+row.id;
const dateFormat=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'});
const timeFormat=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const fileSize=(size:number|null|undefined)=>{
 if(size==null)return '—';
 const unit=Math.min(4,Math.floor(Math.log2(Math.max(1,size))/10));
 return new Intl.NumberFormat('zh-CN',{maximumFractionDigits:2}).format(size/1024**unit)+' '+['B','KiB','MiB','GiB','TiB'][unit];
};

function SelectBox({checked,mixed,label,disabled,onChange}:{checked:boolean;mixed?:boolean;label:string;disabled:boolean;onChange:()=>void}){
 return <input type="checkbox" aria-label={label} checked={checked} aria-checked={mixed?'mixed':checked}
  ref={node=>{if(node)node.indeterminate=!!mixed;}} disabled={disabled} onChange={onChange}/>;
}

export function AdminRecords({kind}:{kind:'recycle-bin'|'audit'}){
 return kind==='recycle-bin'?<RecycleBin/>:<AuditRecords/>;
}

function useRecords<T>(kind:string){
 const [rows,setRows]=useState<T[]>([]),[page,setPage]=useState(0),[more,setMore]=useState(false);
 const [loading,setLoading]=useState(true),[error,setError]=useState(''),[revision,setRevision]=useState(0);
 useEffect(()=>{
  let alive=true;setLoading(true);setError('');
  void api<T[]>(`admin/${kind}?limit=26&offset=${page*25}`).then(items=>{
   if(!alive)return;
   if(!items.length&&page){setPage(p=>p-1);return;}
   setRows(items.slice(0,25));setMore(items.length>25);
  }).catch(e=>{if(alive)setError(e.message);}).finally(()=>{if(alive)setLoading(false);});
  return()=>{alive=false;};
 },[kind,page,revision]);
 return {rows,page,setPage,more,loading,error,reload:()=>setRevision(n=>n+1)};
}

function AuditRecords(){
 const list=useRecords<{id:string;action:string;entity_type:keyof typeof types;created_at:string}>('audit');
 return <section className="panel">
  {list.error&&<p className="error-box" role="alert">{list.error}<button type="button" className="btn btn-quiet" onClick={list.reload}>重试</button></p>}
  {list.loading?<p role="status" className="muted">正在加载…</p>:list.rows.length?<div className="list">{list.rows.map(row=><div key={row.id} className="list-row"><span className="row-main"><strong>{row.action}</strong><small>{types[row.entity_type]?.label||row.entity_type} · {new Date(row.created_at).toLocaleString('zh-CN',{hour12:false})}</small></span></div>)}</div>:<Empty title="暂无操作记录"/>}
  <Pagination page={list.page} onChange={list.setPage} hasMore={list.more} disabled={list.loading||!!list.error}/>
 </section>;
}

function RecycleBin(){
 const list=useRecords<Entry>('recycle-bin');
 const [selected,setSelected]=useState(new Map<string,EntryKey>());
 const [scopes,setScopes]=useState(new Set<string>()),[busy,setBusy]=useState(false);
 const [error,setError]=useState(''),[message,setMessage]=useState(''),[confirmation,setConfirmation]=useState<EntryKey[]|null>(null);
 const lock=useRef(false);
 const groups=new Map<string,Entry[]>();
 for(const row of list.rows){
  const day=row.day||dateFormat.format(new Date(row.deleted_at));
  groups.set(day,[...(groups.get(day)||[]),{...row,day}]);
 }
 const toggle=(row:EntryKey)=>{
  const next=new Map(selected);
  if(next.delete(key(row)))setScopes(new Set([...scopes].filter(scope=>scope!==row.day&&scope!=='all')));
  else next.set(key(row),row);
  setSelected(next);
 };
 async function selectScope(scope:string){
  if(lock.current)return;
  if(scopes.has(scope)){
   setSelected(scope==='all'?new Map():new Map([...selected].filter(([,row])=>row.day!==scope)));
   setScopes(new Set([...scopes].filter(value=>scope!=='all'&&value!==scope&&value!=='all')));
   return;
  }
  lock.current=true;setBusy(true);setError('');
  try{
   const keys=await api<EntryKey[]>('admin/recycle-bin?selection=true'+(scope==='all'?'':'&day='+encodeURIComponent(scope)));
   setSelected(current=>new Map([...current,...keys.map(row=>[key(row),row] as const)]));
   setScopes(current=>new Set([...current,scope,...(scope==='all'?keys.map(row=>row.day):[])]));
  }catch(e:any){setError(e.message);}finally{lock.current=false;setBusy(false);}
 }
 async function perform(action:Action,entries:EntryKey[],single=false){
  if(lock.current||!entries.length)return;
  lock.current=true;setBusy(true);setError('');setMessage('');
  try{
   let succeeded=entries;
   if(action==='restore'&&single)await post(`admin/restore/${entries[0].type}/${entries[0].id}`);
   else {
    const result=await post<{succeeded:EntryKey[];failed:(EntryKey&{message:string})[]}>('admin/recycle-bin/actions',{
     action,items:entries.map(({type,id})=>({type,id})),...(action==='purge'?{confirmed:true}:{}),
    });
    succeeded=result.succeeded;
    if(result.failed.length)setError(`${result.failed.length} 项未处理：${[...new Set(result.failed.map(row=>row.message))].join('；')}`);
   }
   setSelected(current=>{const next=new Map(current);for(const row of succeeded)next.delete(key(row));return next;});
   setScopes(new Set());setConfirmation(null);
   if(succeeded.length)setMessage(`已${action==='restore'?'恢复':'永久删除'} ${succeeded.length} 项`);
   list.reload();
  }catch(e:any){setError(e.message);}finally{lock.current=false;setBusy(false);}
 }
 const disabled=busy||list.loading||!!list.error;
 return <section className="panel recycle-panel">
  <div className="recycle-toolbar">
   <label className="recycle-check"><SelectBox checked={scopes.has('all')} mixed={!scopes.has('all')&&selected.size>0} label="全选回收站" disabled={disabled||(!list.rows.length&&!selected.size)} onChange={()=>void selectScope('all')}/>全选</label>
   {selected.size>0&&<><span role="status">已选 {selected.size} 项</span>
    <button type="button" className="btn btn-quiet btn-small" disabled={busy} onClick={()=>{setSelected(new Map());setScopes(new Set());}}>取消选择</button>
    <div className="recycle-bulk"><button type="button" className="btn btn-secondary btn-small" disabled={disabled} onClick={()=>void perform('restore',[...selected.values()])}><RotateCcw size={14}/>批量恢复</button>
    <button type="button" className="btn btn-quiet btn-small danger-text" disabled={disabled} onClick={()=>setConfirmation([...selected.values()])}><Trash2 size={14}/>批量永久删除</button></div>
   </>}
  </div>
  {(error||list.error)&&<p className="error-box" role="alert">{error||list.error}{list.error&&<button type="button" className="btn btn-quiet" onClick={list.reload}>重试</button>}</p>}
  {message&&<p className="recycle-feedback" role="status">{message}</p>}
  {list.loading?<p role="status" className="muted">正在加载…</p>:groups.size?[...groups].map(([day,rows])=><section className="recycle-group" key={day} aria-label={day+' 删除条目'}>
   <h2><label className="recycle-check"><SelectBox checked={scopes.has(day)} mixed={!scopes.has(day)&&rows.some(row=>selected.has(key(row)))} disabled={disabled} label={'全选 '+day} onChange={()=>void selectScope(day)}/><time dateTime={day}>{day.replace(/^(\d+)-(\d+)-(\d+)$/,'$1年$2月$3日')}</time></label></h2>
   {rows.map(row=>{
    const category=types[row.type],Icon=category.icon;
    return <div className="recycle-row" key={key(row)}>
     <SelectBox checked={selected.has(key(row))} disabled={disabled} label={'选择 '+(row.label||category.label)} onChange={()=>toggle(row)}/>
     <Icon size={18} aria-hidden="true"/>
     <div className="recycle-name"><strong>{row.label||'未命名'+category.label}</strong><small>{category.label} · {timeFormat.format(new Date(row.deleted_at))}</small></div>
     <span className="recycle-size" aria-label="文件大小">{fileSize(row.size_bytes)}</span>
     <div className="recycle-row-actions">
      <button type="button" className="btn btn-quiet btn-small" disabled={disabled} onClick={()=>void perform('restore',[row],true)}>恢复</button>
      <button type="button" className="btn btn-quiet btn-small danger-text" disabled={disabled} onClick={()=>setConfirmation([row])}>永久删除</button>
     </div>
    </div>;
   })}
  </section>):<Empty title="回收站为空"/>}
  <Pagination page={list.page} onChange={list.setPage} hasMore={list.more} disabled={disabled}/>
  {confirmation&&<Overlay title="确认永久删除" close={()=>{if(!busy)setConfirmation(null);}}>
   <p>将永久删除所选的 <strong>{confirmation.length} 项</strong>，删除后无法恢复。</p>
   {confirmation.some(row=>['project','event','task','document'].includes(row.type))&&<p className="muted">随条目保存的子活动、任务、关联在线文档和问卷答卷也会删除。独立上传的文件仍保留在文件库。</p>}
   {error&&<p className="error-box" role="alert">{error}</p>}
   <div className="modal-actions"><button type="button" className="btn btn-secondary" disabled={busy} onClick={()=>setConfirmation(null)}>取消</button>
    <button type="button" className="btn recycle-confirm" disabled={busy} onClick={()=>void perform('purge',confirmation)}>{busy?'正在删除…':'永久删除'}</button></div>
  </Overlay>}
 </section>;
}
