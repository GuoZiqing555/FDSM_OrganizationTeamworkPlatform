'use client';

import {useEffect,useState} from 'react';
import {Eye,LockKeyhole,Pencil,UnlockKeyhole} from 'lucide-react';
import {useMotionSurface} from '@/lib/motion';
import {useWorkspaceRequests} from '@/lib/workspace-requests';
import {PermissionScope,type Policy,type ResourceOptions} from './permission-scope';
import {PermissionPopup} from './permission-popup';
import {reconcileResourceScopes} from '../../../../packages/organization-permissions/resource-scope.cjs';

type Props={resource:'asset'|'document';id:string;label?:string;restricted?:boolean;changed?:()=>unknown;beforeOpen?:()=>Promise<void>};
type ScopeSettings={view_policy:Policy;edit_policy:Policy;options?:ResourceOptions;can_manage:boolean;exam_default?:boolean|null};
const empty=(mode:Policy['mode']):Policy=>({mode,departments:[],account_ids:[]});
const emptyOptions:ResourceOptions={people:[],departments:[],positions:[],tiers:[]};

export function PermissionButton({resource,id,label='权限设置',restricted=false,changed,beforeOpen}:Props){
 const {open,showPanel,setOpen}=useMotionSurface(false,true,'--motion-dialog-exit');
 const [openError,setOpenError]=useState(''),[locked,setLocked]=useState(restricted);
 useEffect(()=>setLocked(restricted),[restricted,id]);
 return <><button type="button" className="btn permission-lock" title={openError||label} aria-label={label} onClick={async()=>{try{await beforeOpen?.();setOpen(true);setOpenError('');}catch(e:any){setOpenError(e.message);}}}>{locked?<LockKeyhole size={15}/>:<UnlockKeyhole size={15}/>}</button>{showPanel&&<PermissionDialog open={open} resource={resource} id={id} close={()=>setOpen(false)} saved={value=>{setLocked(value);void Promise.resolve(changed?.()).catch(()=>{});}}/>}</>;
}

function PermissionDialog({open,resource,id,close,saved}:{open:boolean;resource:'asset'|'document';id:string;close:()=>void;saved:(restricted:boolean)=>void}){
 const {api,patch}=useWorkspaceRequests();
 const [tab,setTab]=useState<'view'|'edit'>('view'),[view,setView]=useState<Policy>(empty('authenticated'));
 const [edit,setEdit]=useState<Policy>({...empty('restricted'),minimum:'standard'}),[options,setOptions]=useState(emptyOptions);
 const [loading,setLoading]=useState(true),[canManage,setCanManage]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [scopeChanged,setScopeChanged]=useState<'view'|'edit'>();
 const [examDefault,setExamDefault]=useState<boolean|null>(null);
 const path=`${resource==='asset'?'assets':'documents'}/${id}/permissions`;
 useEffect(()=>{
  const controller=new AbortController();
  void api<ScopeSettings>(path,{signal:controller.signal}).then(value=>{
   if(controller.signal.aborted)return;
   const base=(policy:Policy):Policy=>policy.mode==='restricted'&&!policy.minimum?{...policy,minimum:'admin'}:policy;
   setView(base(value.view_policy));setEdit(value.edit_policy.mode==='public'&&value.view_policy.mode!=='public'?{...value.edit_policy,mode:'authenticated'}:base(value.edit_policy));
   setOptions({...emptyOptions,...value.options});setCanManage(value.can_manage);setExamDefault(value.exam_default??null);
  }).catch(e=>{if(!controller.signal.aborted)setError(e.message);}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});
  return()=>controller.abort();
 },[path]);
 function changeScope(scope:'view'|'edit',value:Policy){
  if(resource==='asset'){
   const next=reconcileResourceScopes(scope==='view'?value:view,scope==='edit'?value:edit,scope);
   setView(next.view);setEdit(next.edit);setScopeChanged(scope);
  }else if(scope==='edit')setEdit(value);
  else{
   setView(value);
   if(value.mode!=='public'&&edit.mode==='public')setEdit({...edit,mode:'authenticated'});
  }
 }
 async function save(){
  if(busy)return;
  setBusy(true);setError('');
  try{
   await patch(path,{view_policy:view,edit_policy:edit,scope_changed:scopeChanged,...(examDefault!==null?{exam_default:examDefault}:{})});
   saved(!!examDefault||(resource==='document'?view.mode!=='public'||edit.mode!=='authenticated':view.mode!=='authenticated'||edit.mode!=='restricted'||edit.minimum!=='standard'||!!(edit.departments.length||edit.account_ids.length||edit.position_ids?.length)));
   close();
  }catch(problem){setError((problem as Error).message);}finally{setBusy(false);}
 }
 return <PermissionPopup open={open} title={resource==='asset'?'文件权限':'在线文档权限'} description="编辑范围始终受查看与下载范围限制。" busy={busy} close={close}
  footer={<><button type="button" className="btn btn-quiet" disabled={busy} onClick={close}>{canManage?'取消':'关闭'}</button>
   {canManage&&<button type="button" className="btn btn-primary" disabled={busy} onClick={()=>void save()}>{busy?'保存中…':'保存权限'}</button>}</>}>
  {loading?<p role="status" className="muted">正在读取权限…</p>:<>
   {!canManage&&!error&&<p className="muted">当前权限设置</p>}
   <div className="permission-switcher" role="group" aria-label="选择权限类型">
    <button type="button" aria-pressed={tab==='view'} onClick={()=>setTab('view')}><Eye size={16}/>查看与下载</button>
    <button type="button" aria-pressed={tab==='edit'} onClick={()=>setTab('edit')}><Pencil size={16}/>编辑内容</button>
   </div>
   {tab==='view'&&examDefault!==null&&<div className="permission-task-default">
    <label><input type="checkbox" checked={examDefault} disabled={!canManage||busy} onChange={event=>setExamDefault(event.target.checked)}/>应用试卷专项权限</label>
    <p>按「功能权限管理」中的试卷规则核验，并同时应用下方的查看范围。</p>
   </div>}
   {tab==='view'?<PermissionScope key="view" title="查看与下载" value={view} onChange={value=>changeScope('view',value)} options={options} disabled={!canManage||busy}/>:
    <PermissionScope key="edit" title="编辑内容" value={edit} onChange={value=>changeScope('edit',value)} options={options} disabled={!canManage||busy} edit publicView={view.mode==='public'} allowPublicEdit={resource==='asset'}/>}
  </>}
  {error&&<p className="error-box" role="alert">{error}</p>}
 </PermissionPopup>;
}
