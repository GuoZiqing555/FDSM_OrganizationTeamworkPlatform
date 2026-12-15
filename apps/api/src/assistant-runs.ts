import {BadRequestException,ConflictException,NotFoundException} from '@nestjs/common';
import {randomUUID} from 'node:crypto';
import {db,many,one} from './db';
import {Actor,audit} from './security';
import {assetDetail} from './assets';
import {createTextSource} from './sources';
import {createProposal,proposalDetail} from './proposals';
import {planAssistant} from './assistant-engine';
import {assistantSession,conversationContext,traceAssistant} from './assistant-context';
import {assistantDraft,replaceAssistantDraft} from './assistant-drafts';
import {readAssistantAsset} from './assistant-files';
import {readPublicLink} from './assistant-links';
import {fingerprint} from './assistant-contract';
import {featureSettings,requireFeature} from './feature-settings';

export async function startAssistant(actor:Actor,input:any,resume?:{key:string;parent:string;feedback:any;remaining_goal:string}){
 requireFeature('ai');
 const text=String(input.text||'').trim(),asset_ids=input.asset_ids||[],session=await assistantSession(actor);
 if(text.length>12000||!Array.isArray(asset_ids)||asset_ids.length>30||(!resume&&!text&&!asset_ids.length))throw new BadRequestException('请输入说明或选择最多 30 个文件');
 if(input.conversation_id&&input.conversation_id!==session.conversation_id)throw new ConflictException('会话已失效，请重新登录');
 for(const id of asset_ids)await assetDetail(actor,id);
 if(input.revise_proposal_id)await assistantDraft(actor,input.revise_proposal_id,input.expected_revision);
 const requestKey=resume?.key||(input.request_id?`request:${actor.id}:${session.conversation_id}:${String(input.request_id).slice(0,100)}`:null);
 const result=await db.transaction(async tx=>{
  await tx.query('SELECT id FROM ai_login_sessions WHERE id::text=$1 FOR UPDATE',[session.conversation_id]);
  if(requestKey){const old=await one<any>('SELECT id FROM ai_workspace_runs WHERE resume_key=$1',[requestKey],tx);if(old)return {id:old.id};}
  const prior=await one<any>('SELECT * FROM ai_workspace_runs WHERE actor_id=$1 AND conversation_id=$2 ORDER BY turn_index DESC LIMIT 1',[actor.id,session.conversation_id],tx);
  if(!resume&&!input.reply_to&&prior?.context?.phase==='waiting_question'&&!prior.context.answered_by)input.reply_to=prior.id;
  if(input.reply_to){const question=await one<any>('SELECT * FROM ai_workspace_runs WHERE id=$1 AND actor_id=$2 AND conversation_id=$3 FOR UPDATE',[input.reply_to,actor.id,session.conversation_id],tx);if(!question||question.context?.phase!=='waiting_question'||question.context?.answered_by)throw new ConflictException('这个问题已经处理，请查看最新记录');if(input.choice_id&&!question.context?.last_result?.choices?.some((c:any)=>c.id===input.choice_id))throw new BadRequestException('选项已失效');}
  const id=randomUUID(),page=input.page_context&&typeof input.page_context==='object'?Object.fromEntries(['project_id','event_id','task_id','document_id'].filter(k=>/^[0-9a-f-]{36}$/i.test(input.page_context[k]||'')).map(k=>[k,input.page_context[k]])):{};
  const saved={text,asset_ids,page_context:page,revise_proposal_id:input.revise_proposal_id||null,expected_revision:input.expected_revision,reply_to:input.reply_to||null,choice_id:input.choice_id||null,kind:resume?'continuation':'user'};
  const context={phase:'queued',...(resume?{continuation:true,approval_feedback:resume.feedback,remaining_goal:resume.remaining_goal}:{})};
  await tx.query('INSERT INTO ai_workspace_runs(id,actor_id,input,conversation_id,login_session,parent_run_id,turn_index,context,resume_key) VALUES($1,$2,$3,$4,$4,$5,$6,$7,$8)',[id,actor.id,JSON.stringify(saved),session.conversation_id,resume?.parent||prior?.id||null,prior?Number(prior.turn_index)+1:0,JSON.stringify(context),requestKey]);
  if(input.reply_to)await tx.query("UPDATE ai_workspace_runs SET context=context||$2::jsonb WHERE id=$1",[input.reply_to,JSON.stringify({answered_by:id})]);
  await audit(tx,actor,resume?'assistant_resume':'assistant_request','ai_workspace',id,null,{text,asset_ids});return {id};
 });
 await traceAssistant(result.id,resume?'approval_continuation':'user_message',{text,asset_ids});
 startAssistantWorker();void pump();return result;
}
const publicColumns="id,input,status,progress,proposal_ids,conversation_id,turn_index,created_at,updated_at,context->>'phase' AS phase,context->>'answered_by' AS answered_by";
export async function assistantRuns(actor:Actor){await assistantSession(actor);return many(`SELECT ${publicColumns} FROM ai_workspace_runs WHERE actor_id=$1 AND login_session=$2 ORDER BY turn_index DESC LIMIT 30`,[actor.id,actor.login_session]);}
export async function assistantRun(actor:Actor,id:string){await assistantSession(actor);const r=await one(`SELECT ${publicColumns} FROM ai_workspace_runs WHERE id=$1 AND actor_id=$2 AND login_session=$3`,[id,actor.id,actor.login_session]);if(!r)throw new NotFoundException('处理记录不存在');return r;}
export async function cancelAssistant(actor:Actor,id:string){
 await assistantRun(actor,id);
 const didCancel=await db.transaction(async tx=>{
  const cancelled=await one<any>("UPDATE ai_workspace_runs SET status='cancelled',context=context||'{\"phase\":\"cancelled\"}'::jsonb,progress=COALESCE(progress,'[]'::jsonb)||jsonb_build_array(jsonb_build_object('message','本轮不再继续处理。已上传文件和已有草案保留，已执行的修改不受影响。','kind','commentary','activity','cancelled','at',now())),lease_until=NULL,updated_at=now() WHERE id=$1 AND status IN ('queued','running') RETURNING input",[id],tx);
  if(cancelled?.input?.reply_to)await tx.query("UPDATE ai_workspace_runs SET context=context-'answered_by' WHERE id=$1 AND context->>'answered_by'=$2",[cancelled.input.reply_to,id]);
  if(cancelled)await audit(tx,actor,'assistant_cancel','ai_workspace',id,null,{status:'cancelled'});
  return !!cancelled;
 });
 if(didCancel)await traceAssistant(id,'cancelled',{actor_id:actor.id});return assistantRun(actor,id);
}

export async function resumeAssistantProposal(reviewer:Actor,proposalId:string){
 if(!featureSettings().ai)return {resumed:false};
 const proposal=await proposalDetail(reviewer,proposalId),meta=proposal.assistant_meta||{};
 const items=proposal.items as any[];
 if(!meta.remaining_goal||items.some(i=>i.execution_status==='conflicted'||i.execution_status==='pending'&&i.review_status!=='rejected'))return {resumed:false};
 // A rejection is a constraint, not authorization to recreate the same steps.
 if(items.some(i=>i.review_status==='rejected'))return {resumed:false,reason:'adjustment_needed'};
 const parent=await one<any>('SELECT * FROM ai_workspace_runs WHERE proposal_ids @> $1::jsonb ORDER BY created_at DESC LIMIT 1',[JSON.stringify([proposalId])]);if(!parent)return {resumed:false};
 const origin=await one<Actor>('SELECT id,username,role,display_name,org_unit FROM accounts WHERE id=$1 AND deleted_at IS NULL',[parent.actor_id]);if(!origin)return {resumed:false};origin.login_session=parent.login_session;
 try{await assistantSession(origin);}catch{return {resumed:false,reason:'login_ended'};}
 const feedback={proposal_id:proposalId,revision:proposal.revision,items:items.map(i=>({kind:i.kind,label:i.label,review_status:i.review_status,execution_status:i.execution_status,target_id:i.target_id}))};
 const result=await startAssistant(origin,{text:'',asset_ids:[],conversation_id:parent.conversation_id},{key:`resume:${fingerprint(feedback)}`,parent:parent.id,feedback,remaining_goal:meta.remaining_goal});return {...result,resumed:true};
}

async function active(id:string,attempt?:number){const r=await one<any>('SELECT status,attempt FROM ai_workspace_runs WHERE id=$1',[id]);if(r?.status!=='running'||attempt!==undefined&&r.attempt!==attempt)throw Error('ASSISTANT_CANCELLED');}
async function progress(id:string,message:string,extra:any={},attempt?:number){
 await active(id,attempt);const entry={message,at:new Date().toISOString(),...extra};
 await db.query(`UPDATE ai_workspace_runs SET progress=(CASE WHEN $5::text IS NOT NULL AND progress->-1->>'progress_key'=$5 THEN progress-(jsonb_array_length(progress)-1) ELSE progress END)||$2::jsonb,updated_at=now() WHERE id=$1 AND status=$3 AND ($4::int IS NULL OR attempt=$4)`,[id,JSON.stringify([entry]),'running',attempt??null,extra.progress_key||null]);
 if(extra.provider?.phase!=='waiting')await traceAssistant(id,'progress',entry);
}
let timer:NodeJS.Timeout|undefined,pumping=false,workers=0;
export function startAssistantWorker(){if(timer)return;timer=setInterval(()=>void pump(),1800);timer.unref();}
async function pump(){
 if(pumping||workers>=3)return;pumping=true;
 try{
  if(!featureSettings().ai)return;
  const row=await db.transaction(async tx=>{
   await tx.query("UPDATE ai_workspace_runs SET status=CASE WHEN attempt<3 THEN 'queued' ELSE 'failed' END,context=context||jsonb_build_object('phase',CASE WHEN attempt<3 THEN 'queued' ELSE 'failed' END),lease_until=NULL WHERE status='running' AND (lease_until IS NULL OR lease_until<now())");
   const next=await one<any>("SELECT r.* FROM ai_workspace_runs r WHERE r.status='queued' AND NOT EXISTS(SELECT 1 FROM ai_workspace_runs other WHERE other.conversation_id=r.conversation_id AND other.status='running') ORDER BY r.created_at LIMIT 1 FOR UPDATE SKIP LOCKED",[],tx);if(!next)return null;
   const session=await one('SELECT id FROM ai_login_sessions WHERE id::text=$1 FOR UPDATE SKIP LOCKED',[next.conversation_id],tx);if(!session)return null;
   if(await one("SELECT id FROM ai_workspace_runs WHERE conversation_id=$1 AND status='running'",[next.conversation_id],tx))return null;
   await tx.query("UPDATE ai_workspace_runs SET status='running',attempt=attempt+1,lease_until=now()+interval '120 seconds',context=context||'{\"phase\":\"planning\"}'::jsonb WHERE id=$1",[next.id]);return {...next,attempt:next.attempt+1};
  });
  if(row){workers++;const heartbeat=setInterval(()=>void db.query("UPDATE ai_workspace_runs SET lease_until=now()+interval '120 seconds' WHERE id=$1 AND status='running' AND attempt=$2",[row.id,row.attempt]).catch(()=>{}),15000);heartbeat.unref();void processAssistant(row).catch(()=>{}).finally(()=>{clearInterval(heartbeat);workers--;});}
 }catch{/* The durable queue is retried on the next tick. */}finally{pumping=false;}
}
async function processAssistant(run:any){
 const id=run.id,input=run.input;
 const report=(message:string,extra:any={})=>progress(id,message,extra,run.attempt);
 const shouldStop=async()=>{const current=await one<any>('SELECT status,attempt FROM ai_workspace_runs WHERE id=$1',[id]);return current?.status!=='running'||current.attempt!==run.attempt;};
 try{
  const actor=await one<Actor>('SELECT id,username,role,display_name,org_unit FROM accounts WHERE id=$1 AND deleted_at IS NULL',[run.actor_id]);if(!actor)throw new BadRequestException('发起账号已失效');actor.login_session=run.login_session;await assistantSession(actor);
  const saved=await one<any>("SELECT * FROM proposals WHERE assistant_meta->>'run_id'=$1",[id]);if(saved){await report(saved.assistant_meta.summary||'草案已生成',{proposal_id:saved.id});await db.query("UPDATE ai_workspace_runs SET status='completed',lease_until=NULL,proposal_ids=$2,context=context||$3::jsonb WHERE id=$1 AND status='running' AND attempt=$4",[id,JSON.stringify([saved.id]),JSON.stringify({phase:'waiting_approval',last_result:{message:saved.assistant_meta.summary},remaining_goal:saved.assistant_meta.remaining_goal}),run.attempt]);return;}
  await report(input.kind==='continuation'?'我会先核对刚才的审批结果，再接着处理尚未完成的部分。已经执行或被拒绝的事项会作为后续处理的依据。':input.asset_ids.length?'我会先读你的说明和附件，再与已有项目、活动和任务核对，整理出需要补充或调整的内容供你确认。':'我会结合当前页面和这次对话定位相关事项，先核对已有记录，再整理需要调整的内容。',{kind:'commentary',activity:'explain'});
  await report('正在读取本次会话和当前页面，核对可访问的历史记录',{activity:'context'});
  const previous=await conversationContext(actor,run.conversation_id,id);
  let draft=input.revise_proposal_id?await assistantDraft(actor,input.revise_proposal_id,input.expected_revision):null;
  if(!draft&&!run.context?.continuation){const latest=previous.prior_runs.at(-1);const proposalId=latest?.proposals?.at(-1)?.proposal_id;if(proposalId){try{draft=await assistantDraft(actor,proposalId);}catch{/* Executed or legacy proposals remain history, never editable drafts. */}}}
  const context={...previous,...run.context,page_context:input.page_context,reply_to:input.reply_to,choice_id:input.choice_id,...(draft?{draft:draft.context,draft_explicit:!!input.revise_proposal_id}:{})};
  const assets=[];await report(input.kind==='continuation'?'正在接着处理尚未完成的目标':'正在读取说明与附件');
  for(const assetId of input.asset_ids)assets.push(await readAssistantAsset(actor,assetId,report,shouldStop));
  for(const url of (input.text.match(/https:\/\/[^\s<>()，。]+/g)||[]).slice(0,5)){try{assets.push({title:url,text:await readPublicLink(url)});}catch{await report('公开链接未能完整读取，可以补充导出的文件或文字');}}
  const plan=await planAssistant(draft?.origin||actor,input.text,assets,report,context,async(kind,data)=>{await active(id,run.attempt);await traceAssistant(id,kind,data);},shouldStop);await active(id,run.attempt);
  const meta={version:2,summary:plan.message,assumptions:plan.assumptions||[],alternatives:plan.alternatives||[],remaining_goal:plan.remaining_goal||'',run_id:id,run_attempt:run.attempt};
  let proposalId:string|undefined;
  if(plan.suggestions){
   if(draft&&plan.revising){await replaceAssistantDraft(actor,draft.proposal.id,draft.proposal.revision,plan.suggestions,meta,id);proposalId=draft.proposal.id;}
   else {const source=await createTextSource(actor,{kind:'assistant_workspace',title:input.text.slice(0,50)||'继续维护事项',text:[input.text,...previous.prior_runs.map((r:any)=>r.input?.text||''),...assets.map(a=>a.title+'\n'+a.text)].join('\n').slice(0,59000)});const p=await createProposal(source.id,null,'AI 工作区 · 修改草案',plan.suggestions,meta);proposalId=p.id;}
  }
  const phase=plan.failed?'failed':proposalId?'waiting_approval':plan.waiting_question?'waiting_question':'completed';
  const last={message:plan.message,links:plan.links||[],choices:plan.choices||[],assumptions:plan.assumptions||[],alternatives:plan.alternatives||[],...(proposalId?{proposal_id:proposalId}:{})};
  await report(plan.message,last);
  await db.query("UPDATE ai_workspace_runs SET status=CASE WHEN ($3::jsonb)->>'phase'='failed' THEN 'failed' ELSE 'completed' END,lease_until=NULL,proposal_ids=$2,context=context||$3::jsonb,updated_at=now() WHERE id=$1 AND status='running' AND attempt=$4",[id,JSON.stringify(proposalId?[proposalId]:[]),JSON.stringify({phase,references:plan.references||[],question:plan.waiting_question?plan.message:null,last_result:last,remaining_goal:meta.remaining_goal}),run.attempt]);
 }catch(e:any){if(e?.message==='ASSISTANT_CANCELLED')return;const message=e.status===403?'当前账号没有此权限':e.message||'处理失败';await traceAssistant(id,'failed',{message,retry_count:e.retry_count||0,provider_reason:e.provider_reason||null,provider_status:e.provider_status||null,provider_code:e.provider_code||null});await db.query("UPDATE ai_workspace_runs SET status='failed',lease_until=NULL,context=context||'{\"phase\":\"failed\"}'::jsonb,progress=progress||$2::jsonb,updated_at=now() WHERE id=$1 AND status='running' AND attempt=$3",[id,JSON.stringify([{message:`本次未执行修改：${message}。已有文件和草案会保留。`,at:new Date().toISOString(),retry_count:e.retry_count||0}]),run.attempt]);}
}
