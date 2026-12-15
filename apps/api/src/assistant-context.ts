import {BadRequestException,ConflictException,NotFoundException} from '@nestjs/common';
import {db,many,one} from './db';
import {Actor,requireRole} from './security';
import {assetDetail} from './assets';
import {assistantResources} from './assistant-reader';
import {assertTaskAccess} from './task-features';
import {documentContext} from './online-documents';

export async function traceAssistant(runId:string,kind:string,data:any){
 await db.query('INSERT INTO ai_run_trace(run_id,kind,data) VALUES($1,$2,$3)',[runId,kind,JSON.stringify(data)]);
}
export async function assistantSession(actor:Actor){
 if(!actor.login_session)throw new BadRequestException('请重新登录以开始新的 AI 会话');
 const session=await one('SELECT id FROM ai_login_sessions WHERE id::text=$1 AND actor_id=$2 AND closed_at IS NULL',[actor.login_session,actor.id]);
 if(!session)throw new ConflictException('此登录的 AI 上下文已结束，请重新登录');
 return {conversation_id:actor.login_session};
}
export async function conversationContext(actor:Actor,conversationId:string,excludeId?:string){
 if(!conversationId)return {prior_runs:[]};
 await assistantSession(actor);
 if(conversationId!==actor.login_session)throw new BadRequestException('会话不属于本次登录');
 const rows=await many<any>('SELECT id,input,status,progress,context,proposal_ids,turn_index FROM ai_workspace_runs WHERE actor_id=$1 AND conversation_id=$2 AND login_session=$3 AND ($4::uuid IS NULL OR id<>$4) AND status NOT IN (\'queued\',\'running\') ORDER BY turn_index DESC LIMIT 12',[actor.id,conversationId,actor.login_session,excludeId||null]);
 const prior=[];
 const readableRefs=new Map<string,boolean>();
 const resources=assistantResources(actor,async()=>{});
 const canRead=async(type:string,id:string)=>{
  const key=`${type}:${id}`;if(readableRefs.has(key))return readableRefs.get(key);
  try{
   if(type==='task')await assertTaskAccess(actor,id);
   else if(type==='asset')await assetDetail(actor,id);
   else if(type==='document')await documentContext(actor,id);
   else if(type==='project'){if(!await one('SELECT id FROM projects WHERE id=$1 AND deleted_at IS NULL',[id]))throw Error();}
   else if(type==='event'){if(!await one('SELECT e.id FROM events e JOIN projects p ON p.id=e.project_id WHERE e.id=$1 AND e.deleted_at IS NULL AND p.deleted_at IS NULL',[id]))throw Error();}
   else await resources.read(type,id);
   readableRefs.set(key,true);return true;
  }catch{readableRefs.set(key,false);return false;}
 };
 for(const row of rows.reverse()){
  // Recheck previous sources before bringing them into a new request. Never recurse previous contexts.
 let readable=true;
  if(row.status==='cancelled')continue;
  for(const assetId of row.input?.asset_ids||[])if(!await canRead('asset',assetId)){readable=false;break;}
  for(const ref of row.context?.references||[])if(!await canRead(ref.type,ref.id)){readable=false;break;}
  if(!readable)continue;
  const reviews=[];
  for(const id of row.proposal_ids||[]){const items=await many<any>('SELECT sequence,kind,label,review_status,execution_status,target_id,payload FROM proposal_items WHERE proposal_id=$1 ORDER BY sequence',[id]);reviews.push({proposal_id:id,items:items.map(i=>({sequence:i.sequence,kind:i.kind,label:i.label,review_status:i.review_status,execution_status:i.execution_status,target_id:i.target_id,changes:i.payload.preview}))});}
  prior.push({id:row.id,input:row.input,status:row.status,result:row.context?.last_result,question:row.context?.question,proposals:reviews,references:row.context?.references||[]});
 }
 return {prior_runs:prior};
}
export async function assistantAudit(actor:Actor,runId?:string){
 requireRole(actor,'admin');
 if(!runId)return many('SELECT id,actor_id,input,status,conversation_id,turn_index,parent_run_id,created_at FROM ai_workspace_runs ORDER BY created_at DESC LIMIT 100');
 const run=await one('SELECT * FROM ai_workspace_runs WHERE id=$1',[runId]);if(!run)throw new NotFoundException('处理记录不存在');
 return {run,trace:await many('SELECT kind,data,created_at FROM ai_run_trace WHERE run_id=$1 ORDER BY id',[runId])};
}
