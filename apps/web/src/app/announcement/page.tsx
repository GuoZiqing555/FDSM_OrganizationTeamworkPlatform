'use client';

import {useEffect,useState} from 'react';
import {PencilLine} from 'lucide-react';
import {Shell,Empty} from '@/components/shell';
import {api,patch} from '@/lib/api';
import {useActor} from '@/lib/use-actor';

type Notice={version:number;heading:string;content:string};

function Announcement(){
 const actor=useActor();
 const [notice,setNotice]=useState<Notice>();
 const [draft,setDraft]=useState<Notice>();
 const [error,setError]=useState('');
 const [busy,setBusy]=useState(false);
 useEffect(()=>{
  const controller=new AbortController();
  api<Notice>('organization/announcement',{signal:controller.signal}).then(setNotice).catch(e=>{
   if(!controller.signal.aborted)setError(e.message);
  });
  return ()=>controller.abort();
 },[]);
 async function publish(){
  if(!draft||busy)return;
  setBusy(true);
  setError('');
  try{
   const {version,heading,content}=draft;
   setNotice(await patch<Notice>('organization/announcement',{expected_version:version,heading,content}));
   setDraft(undefined);
  }catch(e){setError((e as Error).message);}
  finally{setBusy(false);}
 }
 return <article className="panel organization-notice">
  {error&&<p className="error-box" role="alert">{error} <button className="btn btn-quiet" onClick={()=>location.reload()}>重新加载</button></p>}
  {!notice?!error&&<p className="muted">正在读取公告…</p>:draft&&actor?.role==='admin'?
   <form onSubmit={e=>{e.preventDefault();void publish();}}>
    <label>公告标题<input autoFocus required maxLength={60} value={draft.heading} onChange={e=>setDraft({...draft,heading:e.target.value})}/></label>
    <label>正文<textarea rows={12} maxLength={4000} value={draft.content} onChange={e=>setDraft({...draft,content:e.target.value})}/></label>
    <p className="muted">{draft.content.length} / 4000　发布后，组织内所有成员都能看到。清空正文可以撤下公告。</p>
    <footer><button type="button" disabled={busy} className="btn btn-quiet" onClick={()=>{setError('');setDraft(undefined);}}>取消</button>
    <button disabled={!draft.heading.trim()||busy} className="btn btn-primary">{busy?'保存中…':draft.content.trim()?'发布公告':'撤下公告'}</button></footer>
   </form>:<>
    <header><h2>{notice.heading}</h2>{actor?.role==='admin'&&<button className="btn btn-secondary" onClick={()=>setDraft(notice)}><PencilLine size={16}/>编辑公告</button>}</header>
    {notice.content?<p>{notice.content}</p>:<Empty title="暂时没有公告"/>}
   </>}
 </article>;
}

export default function AnnouncementPage(){
 return <Shell title="组织公告"><Announcement/></Shell>;
}
