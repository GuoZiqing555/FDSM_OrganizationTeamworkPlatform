'use client';
import {withRequestTimeout} from '@/lib/request-timeout';
import {Region} from '@/components/region';
import {browserId} from '@/lib/browser-id';

import {tenantSessionStorage} from '@/lib/tenant-path';

import Link from '@/lib/tenant-navigation';
import {usePathname} from '@/lib/tenant-navigation';
import {useCallback,useEffect,useRef,useState} from 'react';
import {Sparkles,X,Paperclip,ArrowUp,ArrowDown,Check,ChevronRight,FileText,AlertCircle,Maximize2,Square} from 'lucide-react';
import {api,post} from '@/lib/api';
import {ProposalReview} from './proposal-review';
import {PageAddress} from './page-address';
import {TaskDialog} from './task-dialog-redesign';
import {assistantDisplayText} from '@/lib/assistant-display';
import {AssistantActivity} from './assistant-activity';
import {transcriptSteps} from '@/lib/assistant-transcript';
import {useFeatures} from '@/lib/features';
import {useMotionSurface} from '@/lib/motion';

function ProcessingGlyph({active=false}:{active?:boolean}){
 return <svg className={`aw-glyph ${active?'is-working':''}`} viewBox="0 0 40 40" fill="none" aria-hidden="true"><g className="aw-glyph-orbit"><path d="M20 3v6m0 22v6M3 20h6m22 0h6M8 8l4 4m16 16 4 4M8 32l4-4m16-16 4-4" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/></g><path className="aw-glyph-core" d="m20 12 8 8-8 8-8-8Z" fill="currentColor"/><circle cx="20" cy="20" r="2.2" fill="var(--aw-surface)"/></svg>;
}
type Attachment={file:File;assetId?:string;uploading?:boolean;upload?:Promise<string|undefined>;error?:string};
const working=(run:any)=>['queued','running'].includes(run.status);
const time=(value:string)=>new Date(value).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'});

export function AssistantDock({expanded=false}:{expanded?:boolean}){
 const {ready,flags}=useFeatures();
 const {open,showPanel,setOpen}=useMotionSurface(expanded,ready&&flags.animations,'--motion-drawer-exit');
 const [text,setText]=useState(''),[files,setFiles]=useState<Attachment[]>([]),[runs,setRuns]=useState<any[]>([]),[conversationId,setConversationId]=useState('');
 const [busy,setBusy]=useState(false),[stopping,setStopping]=useState(false),[loading,setLoading]=useState(true),[error,setError]=useState(''),[uploadStatus,setUploadStatus]=useState(''),[away,setAway]=useState(false);
 const [connectionError,setConnectionError]=useState(''),[pollEpoch,setPollEpoch]=useState(0);
 const pathname=usePathname();
 const [revision,setRevision]=useState<any>(null),[reply,setReply]=useState<any>(null);
 const [existingAssets,setExistingAssets]=useState<{id:string;title:string}[]>([]);
 const requestKey=useRef<string|null>(null);
 const stopLock=useRef(false),sendLock=useRef(false),terminalRuns=useRef(new Map<string,any>());
 const [taskPopup,setTaskPopup]=useState<string|null>(null);
 const history=useRef<HTMLDivElement>(null),content=useRef<HTMLDivElement>(null),textarea=useRef<HTMLTextAreaElement>(null),picker=useRef<HTMLInputElement>(null),stick=useRef(true);
 const active=runs.some(working);
 useEffect(()=>{const draft=new URLSearchParams(window.location.search).get('draft');if(draft)api(`proposals/${draft}`).then(p=>{setRevision(p);setText(tenantSessionStorage.getItem('assistant_revision_prompt')||'');tenantSessionStorage.removeItem('assistant_revision_prompt');}).catch(e=>setError(e.message));},[]);
 useEffect(()=>{if(!expanded)return;const params=new URLSearchParams(window.location.search),asset=params.get('asset'),source=params.get('source');if(asset)api(`assets/${asset}`).then(a=>{setExistingAssets([{id:a.id,title:a.title}]);setText('请判断这份资料适合归档到哪个已有任务，说明依据并生成可修改的草案。');}).catch(e=>setError(e.message));if(source)api(`sources/${source}`).then(s=>{setText(`请根据以下记录维护系统，区分确定安排、暂定事项和备选想法：\n${s.paragraphs?.map((p:any)=>p.text).join('\n')||''}`.slice(0,12000));if(s.asset_id)api(`assets/${s.asset_id}`).then(a=>setExistingAssets([{id:a.id,title:a.title}])).catch(e=>setError(e.message));}).catch(e=>setError(e.message));},[expanded]);
 useEffect(()=>{requestKey.current=null;},[text,revision?.id,reply?.reply_to]);
 function revise(proposal:any,prompt:string){setRevision(proposal);setReply(null);setText(prompt);textarea.current?.focus();}
 useEffect(()=>{const refresh=()=>void load().catch(()=>{});window.addEventListener('assistant-draft-updated',refresh);return()=>window.removeEventListener('assistant-draft-updated',refresh);},[conversationId]);
 useEffect(()=>{api('ai/session').then(session=>{tenantSessionStorage.setItem('ai_conversation_id',session.conversation_id);setConversationId(session.conversation_id);}).catch(e=>{setError(e.message);setLoading(false);});},[]);
 const load=useCallback(async(signal?:AbortSignal)=>{if(!conversationId)return;const value=await withRequestTimeout(12000,request=>api<any[]>('ai/runs',{signal:request}),signal);if(signal?.aborted)return;setRuns(value.filter(run=>run.conversation_id===conversationId).map(run=>working(run)&&terminalRuns.current.has(run.id)?terminalRuns.current.get(run.id):run));setConnectionError('');},[conversationId]);
 useEffect(()=>{
  if(!open||!conversationId)return;let stopped=false,failures=0,timer:ReturnType<typeof setTimeout>|undefined;
  const controller=new AbortController();
  async function poll(){
   let delay=active?1000:4000;
   try{await load(controller.signal);failures=0;}
   catch(e:any){
    if(stopped)return;failures++;
    if(e.status===401||e.status===403){setConnectionError('登录或访问权限已变化，请重新登录。');return;}
    if(failures>5){setConnectionError('进度连接已重试 5 次，仍未恢复。无需重复提交任务，可以重新连接查看结果。');return;}
    delay=Math.min(16000,1000*2**(failures-1));setConnectionError(`进度连接暂时中断，${delay/1000} 秒后第 ${failures}/5 次重连。后台处理可能仍在继续。`);
   }finally{if(!stopped)setLoading(false);}
   if(!stopped)timer=setTimeout(poll,delay);
  }
  void poll();return()=>{stopped=true;controller.abort();if(timer)clearTimeout(timer);};
 },[open,active,conversationId,load,pollEpoch]);
 const scrollToEnd=useCallback(()=>{const el=history.current;if(el){el.scrollTop=el.scrollHeight;stick.current=true;setAway(false);}},[]);
 useEffect(()=>{if(!open||!content.current)return;const observer=new ResizeObserver(()=>{if(stick.current)scrollToEnd();});observer.observe(content.current);return()=>observer.disconnect();},[open,scrollToEnd]);
 useEffect(()=>{const el=textarea.current;if(el){el.style.height='auto';el.style.height=`${Math.min(el.scrollHeight,150)}px`;}},[text,open]);
 async function uploadFile(file:File){const body=new FormData();body.append('file',file);return (await api('assets/upload',{method:'POST',body})).asset_id as string;}
 function addFiles(selected:File[],autoUpload=false){
  const accepted=selected.slice(0,Math.max(0,30-files.length-existingAssets.length));
  const added:Attachment[]=accepted.map(file=>({file,uploading:autoUpload}));
  const merged=[...files,...added];
  setError(selected.length>accepted.length?'一次最多添加 30 个文件，其余文件可以下一次发送。':'');
  setFiles(merged.slice(0,30));
  if(autoUpload){let queue=Promise.resolve();for(const item of added){
   item.upload=queue.then(()=>uploadFile(item.file)).then(id=>{setFiles(current=>current.map(x=>x.file===item.file?{...x,assetId:id,uploading:false,error:undefined}:x));return id;}).catch(()=>{setFiles(current=>current.map(x=>x.file===item.file?{...x,uploading:false,error:'上传失败，发送时重试'}:x));return undefined;});
   queue=item.upload.then(()=>{});
  }}
 }
 function paste(e:React.ClipboardEvent<HTMLTextAreaElement>){
  const selected=Array.from(e.clipboardData.files);
  if(!selected.length||busy)return;
  e.preventDefault();addFiles(selected,true);
  const pastedText=e.clipboardData.getData('text/plain');
  if(pastedText){const start=e.currentTarget.selectionStart,end=e.currentTarget.selectionEnd;setText(current=>(current.slice(0,start)+pastedText+current.slice(end)).slice(0,12000));}
 }
 async function submit(e:React.FormEvent){e.preventDefault();await send(text,files);}
 async function stopProcessing(){
  if(stopLock.current)return;
  const activeRuns=runs.filter(working);
  if(!activeRuns.length)return;
  stopLock.current=true;
  setStopping(true);setError('');
  try{
   const results=await Promise.allSettled(activeRuns.map(async run=>{
    const result=await withRequestTimeout(15000,signal=>api<any>(`ai/runs/${run.id}/cancel`,{method:'POST',body:'{}',signal}));
    if(!working(result)&&result.status){terminalRuns.current.set(result.id,result);setRuns(current=>current.map(item=>item.id===result.id?result:item));}
   }));
   if(results.some(result=>result.status==='rejected'))setError('未能确认所有请求已停止，请检查网络后重试。');
   void load().catch(()=>{});
  }finally{stopLock.current=false;setStopping(false);textarea.current?.focus();}
 }
 async function send(message:string,attachments:Attachment[],preserveDraft=false,answer?:any){
  if(sendLock.current||active||stopLock.current||(!message.trim()&&!attachments.length&&!existingAssets.length)||!conversationId)return;
  sendLock.current=true;setBusy(true);setError('');const uploaded:Attachment[]=[],failed:Attachment[]=[];
  try{
   for(const [i,item] of attachments.entries()){
    setUploadStatus(`正在上传 ${i+1}/${files.length} · ${item.file.name}`);
    if(item.assetId){uploaded.push(item);continue;}
    try{const assetId=(item.upload?await item.upload:undefined)||await uploadFile(item.file);uploaded.push({...item,assetId,uploading:false,error:undefined});}catch{failed.push({...item,uploading:false,error:'上传失败，发送时重试'});}
   }
   // Keep successful uploads if submitting the request fails, so retrying does not duplicate files.
   if(!preserveDraft)setFiles([...uploaded,...failed]);
   if(uploaded.length||existingAssets.length||message.trim()){
    setUploadStatus('正在提交请求');
    const page:any={};const match=pathname.match(/^\/(projects|events|tasks|documents)\/([0-9a-f-]{36})/i);if(match)page[({projects:'project_id',events:'event_id',tasks:'task_id',documents:'document_id'} as any)[match[1]]]=match[2];const task=new URLSearchParams(window.location.search).get('task');if(task)page.task_id=task;
    requestKey.current||=browserId();
    if(taskPopup)page.task_id=taskPopup;
    const result=await post('ai/runs',{text:message,asset_ids:[...existingAssets.map(a=>a.id),...uploaded.map(item=>item.assetId)],conversation_id:conversationId,page_context:page,request_id:requestKey.current,...(revision?{revise_proposal_id:revision.id,expected_revision:revision.revision}:{}),...(answer||reply||{})});requestKey.current=null;setReply(null);setRevision(null);setExistingAssets([]);
    setRuns(current=>[{id:result.id,conversation_id:conversationId,input:{text:message,asset_ids:uploaded.map(item=>item.assetId)},status:'queued',progress:[],created_at:new Date().toISOString()},...current]);
    if(!preserveDraft){setText('');setFiles(failed);}stick.current=true;setAway(false);
    await load();
   }
   if(failed.length)setError(`${failed.length} 个文件未上传成功，已保留在输入框中，可再次发送。`);
  }catch(e:any){setError(e.message);}finally{sendLock.current=false;setBusy(false);setUploadStatus('');textarea.current?.focus();}
 }
 return <div className={`assistant-workspace ${expanded?'is-embedded':'is-floating'} ${open?'is-open':''}`}>
  {showPanel&&<section className="aw-panel" aria-label="AI 工作区" hidden={!open} inert={!open}>
   <header className="aw-header"><div className="aw-heading">{expanded?<PageAddress className="aw-address" items={[{label:'我的主页',href:'/'},{label:'AI 工作区',href:'/ai'}]}/>:<strong>AI 工作区</strong>}<span className={`aw-connection ${active?'is-active':''}`}><i/>{active?'正在处理':'准备就绪'}</span></div><div className="aw-header-actions"><Region name="assistant.actions" items={{
   proposals:<Link href="/proposals">审批队列<ChevronRight size={14}/></Link>,
   window:!expanded&&<><Link href="/ai" aria-label="展开完整 AI 工作区" title="展开工作区"><Maximize2 size={16}/></Link><button type="button" aria-label="关闭 AI 工作区" onClick={()=>setOpen(false)}><X size={18}/></button></>,
  }}/></div></header>
   <div className="aw-transcript" ref={history} onScroll={()=>{const el=history.current;if(!el)return;stick.current=el.scrollHeight-el.scrollTop-el.clientHeight<90;setAway(!stick.current);}} aria-label="对话与处理记录" tabIndex={0}>
    <div className="aw-transcript-inner" ref={content}>
     {!runs.length&&<div className="aw-welcome"><div className="aw-welcome-art"><span className="aw-art-square"/><ProcessingGlyph active={loading}/><span className="aw-art-dot"/></div><span className="aw-eyebrow">你的工作，从这里继续</span><h1>{loading?'正在读取工作记录':'有什么需要一起处理？'}</h1><p>找到一项任务，调整活动安排，或归档刚收到的资料。</p>{!loading&&<div className="aw-suggestions">{['查找我关联的任务','修改项目或活动安排','将文件归档到任务'].map(label=><button type="button" key={label} onClick={()=>{setText(label==='查找我关联的任务'?label:label==='修改项目或活动安排'?'请把【项目名】的【活动名】时间调整为：':'请将附件归档到【项目名】的【活动名】下的【任务名】');textarea.current?.focus();}}>{label}<ChevronRight size={13}/></button>)}</div>}</div>}
     {[...runs].reverse().map(run=>{
      const running=working(run),steps=transcriptSteps(run.progress||[]);
      return <article key={run.id} className="aw-turn"><div className="aw-user-message"><div className="aw-user-meta">{run.input.kind==='continuation'?'审批后继续':'你'}<span>{run.created_at?time(run.created_at):''}</span></div><div className="aw-user-bubble">{run.input.text&&<p>{run.input.text}</p>}{run.input.asset_ids?.length>0&&<span className="aw-message-attachments"><Paperclip size={13}/>{run.input.asset_ids.length} 个附件</span>}{!run.input.text&&!run.input.asset_ids?.length&&<p>整理上传资料</p>}</div></div>
       <div className="aw-response"><div className="aw-agent-heading"><ProcessingGlyph active={running}/><strong>工作助手</strong><span>{running?'正在处理':run.status==='failed'?'本次未完成':'处理记录'}</span></div>
        <><ol className="aw-steps">{steps.map((step:any,i:number)=>{const current=running&&i===steps.length-1;return <li className={`aw-step ${step.kind==='commentary'?'is-commentary':''} ${current?'is-current':''} ${!running&&i===steps.length-1?'is-result':''} ${run.status==='failed'&&i===steps.length-1?'is-error':''}`} key={`${run.id}-${i}`}><span className="aw-step-mark" aria-hidden="true">{current?<span/>:run.status==='failed'&&i===steps.length-1?<AlertCircle size={12}/>:step.state==='completed'||!running&&i===steps.length-1&&run.status==='completed'?<Check size={11}/>:<ChevronRight size={11}/>}</span><div className="aw-step-body"><div className="aw-step-line"><p>{!running&&i===steps.length-1&&<strong className="aw-result-title">{run.status==='failed'?'需要你留意':run.phase==='waiting_question'?'请确认一下':run.phase==='waiting_approval'?'等待确认':run.status==='cancelled'?'已停止':'处理结果'}</strong>}{assistantDisplayText(step.message,step.links)}</p><time dateTime={step.at}>{time(step.at)}</time></div>{step.assumptions?.length>0&&!step.proposal_id&&<details className="ai-draft-basis"><summary>判断依据与假设</summary>{step.assumptions.map((s:string,i:number)=><p key={i}>{assistantDisplayText(s)}</p>)}</details>}{step.alternatives?.length>0&&<details className="ai-draft-basis"><summary>其它可选方案</summary>{step.alternatives.map((s:string,i:number)=><button className="aw-alternative" type="button" key={i} onClick={()=>{setText(s);textarea.current?.focus();}}>{assistantDisplayText(s)}</button>)}</details>}{step.choices?.length>0&&<div className="aw-choices" role="group" aria-label="继续处理选项">{step.choices.map((choice:any)=><button type="button" key={choice.id} disabled={busy||active||!!run.answered_by} onClick={()=>{if(choice.id==='custom'||choice.label==='自定义'){setReply({reply_to:run.id});textarea.current?.focus();}else void send(choice.label,[],true,{reply_to:run.id,choice_id:choice.id});}}><span>{assistantDisplayText(choice.label)}</span><small>{assistantDisplayText(choice.description)}</small><ChevronRight size={13}/></button>)}</div>}{step.links?.length>0&&<div className="assistant-result-links">{step.links.map((link:any)=>link.target_type==='task'?<button type="button" key={link.href} className="assistant-open-task" onClick={()=>setTaskPopup(link.target_id)}>打开任务 · {assistantDisplayText(link.label)}<ChevronRight size={13}/></button>:<Link key={link.href} href={link.href}>{assistantDisplayText(link.label)}<ChevronRight size={13}/></Link>)}</div>}{step.proposal_id&&<div className="aw-approval"><div className="aw-approval-label"><FileText size={14}/>变更确认</div><ProposalReview id={step.proposal_id} compact={!expanded} onOpenTask={setTaskPopup} onRevise={revise}/></div>}</div></li>;})}</ol></>
        {running&&<AssistantActivity run={run} disconnected={!!connectionError}/>}
       </div>
      </article>;
     })}
    </div>
   </div>
   <footer className="aw-composer-dock">{away&&<button type="button" className="aw-jump" onClick={scrollToEnd}><ArrowDown size={13}/>回到最新记录</button>}
    <>{revision&&<div className="aw-revision-context"><span>正在调整草案</span><button type="button" aria-label="退出草案修改" onClick={()=>setRevision(null)}><X size={13}/></button></div>}{reply&&<div className="aw-revision-context"><span>回答上方问题</span><button type="button" aria-label="取消回答" onClick={()=>setReply(null)}><X size={13}/></button></div>}</><form className={`aw-composer ${busy?'is-submitting':''}`} onSubmit={submit}>
     {files.length>0&&<div className="aw-attachments">{files.map((item,i)=><span key={`${item.file.name}-${i}`} title={item.file.name}><FileText size={13}/><span>{item.file.name}{item.uploading?' \u00b7 \u4e0a\u4f20\u4e2d':item.error?' \u00b7 '+item.error:item.assetId?' \u00b7 \u5df2\u4e0a\u4f20':''}</span><button type="button" disabled={busy} aria-label={`移除附件 ${item.file.name}`} onClick={()=>setFiles(current=>current.filter((_,index)=>index!==i))}><X size={12}/></button></span>)}</div>}
     {!!existingAssets.length&&<div className="aw-attachments">{existingAssets.map(a=><span key={a.id}><FileText size={13}/><span>{a.title} · 已在文件库</span><button type="button" aria-label={`移除 ${a.title}`} disabled={busy} onClick={()=>setExistingAssets(current=>current.filter(x=>x.id!==a.id))}><X size={12}/></button></span>)}</div>}
     <textarea onPaste={paste} ref={textarea} rows={2} maxLength={12000} disabled={busy} aria-label="AI 指令或文件说明" placeholder={revision?'告诉我哪一项需要调整，其余内容会保留…':'描述你想调整的事项，或附上文件…'} value={text} onChange={e=>setText(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing&&!e.repeat){e.preventDefault();e.currentTarget.form?.requestSubmit();}}}/>
     <div className="aw-composer-toolbar">
      <button type="button" className="aw-attach" disabled={busy||stopping} aria-label="添加附件，可多选" title="添加附件，可多选" onClick={()=>picker.current?.click()}><Paperclip size={18}/></button>
      <input hidden ref={picker} type="file" multiple onChange={e=>{addFiles(Array.from(e.target.files||[]));e.target.value='';}}/>
      <span className="aw-composer-label" role="status">{stopping?'正在停止处理…':busy?uploadStatus:active?'可以先写下一条，停止后再发送':'系统操作助手'}</span>
      <span className="aw-key-hint">{active?'':'Enter 发送 · Shift + Enter 换行'}</span>
      {active||stopping?<button type="button" className="aw-stop" disabled={stopping} onClick={()=>void stopProcessing()} aria-label={stopping?'正在停止处理':'停止处理'} title="停止本轮 AI 处理"><Square size={12} fill="currentColor"/>{stopping?'正在停止…':'停止'}</button>:<button type="submit" className="aw-send" disabled={busy||(!text.trim()&&!files.length&&!existingAssets.length)} aria-label={busy?'正在发送':'发送消息'} title="发送消息">{busy?<span className="aw-send-spinner"/>:<ArrowUp size={19}/>}</button>}
     </div>
    </form>
    {error&&<div className="aw-error" role="alert"><AlertCircle size={14}/><span>{error}</span><button type="button" aria-label="关闭提示" onClick={()=>setError('')}><X size={13}/></button></div>}
    {connectionError&&<div className="aw-error aw-connection-error" role="status"><AlertCircle size={14}/><span>{connectionError}</span><button type="button" onClick={()=>{setConnectionError('');setPollEpoch(v=>v+1);}}>重新连接</button></div>}
    <p className="aw-footnote">操作进度在上方展开，变更由你确认后执行。</p>
   </footer>
  </section>}<TaskDialog id={taskPopup} close={()=>setTaskPopup(null)}/>
  {!expanded&&<button className="aw-fab" aria-label={open?'收起 AI 工作区':'打开 AI 工作区'} aria-expanded={open} onClick={()=>setOpen(value=>!value)}>{open?<X size={22}/>:<Sparkles size={21}/>}</button>}
 </div>;
}
