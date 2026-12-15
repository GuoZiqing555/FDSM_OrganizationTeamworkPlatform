import {BadRequestException,ConflictException} from '@nestjs/common';
import {randomUUID} from 'node:crypto';
import {db,many,one} from './db';
import {Actor,audit} from './security';
import {proposalDetail} from './proposals';
import {assistantResources} from './assistant-reader';
import {operationPayload,operationType,fingerprint} from './assistant-contract';
import {previewPlan} from './assistant-planner';
import {taskPreset} from './task-catalog';

export async function assistantDraft(actor:Actor,id:string,revision?:number){
 const p=await proposalDetail(actor,id);
 if(p.assistant_meta?.version!==2)throw new BadRequestException('旧版草案请重新描述要求生成新的修改建议');
 if(revision!==undefined&&p.revision!==revision)throw new ConflictException('草案已更新，请查看最新版本');
 if(p.items.some((i:any)=>i.execution_status==='completed'))throw new ConflictException('此草案已有执行记录，请新建纠正方案；已执行内容不会被覆盖');
 const origin=await one<Actor>('SELECT a.id,a.username,a.display_name,a.role,a.org_unit FROM accounts a JOIN sources s ON s.created_by=a.id WHERE s.id=$1 AND a.deleted_at IS NULL',[p.source_id]);
 if(!origin)throw new BadRequestException('发起账号已失效');
 const paragraphs=await many<any>('SELECT text FROM source_paragraphs WHERE source_id=$1 ORDER BY anchor',[p.source_id]);
 return {proposal:p,origin,context:{id:p.id,revision:p.revision,operations:p.items.map((i:any)=>({...i.payload.operation,review_status:i.review_status})),evidence:[...paragraphs.map(p=>p.text),...p.items.map((i:any)=>i.payload.evidence_quote||'')].join('\n'),summary:p.assistant_meta.summary,remaining_goal:p.assistant_meta.remaining_goal}};
}
function effect(item:any){const p=item.payload;return fingerprint({kind:item.kind,payload:Object.fromEntries(Object.entries(p).filter(([k])=>!['before','operation','evidence_quote','preview'].includes(k))),changes:p.preview?.rows,deps:item.depends_on});}
export async function replaceAssistantDraft(actor:Actor,id:string,revision:number,suggestions:any[],meta:any,runId?:string){
 await proposalDetail(actor,id);
 return db.transaction(async tx=>{
  const p=await one<any>('SELECT * FROM proposals WHERE id=$1 FOR UPDATE',[id],tx);
  if(runId){const run=await one<any>('SELECT status,attempt FROM ai_workspace_runs WHERE id=$1 FOR UPDATE',[runId],tx);if(run?.status!=='running'||run.attempt!==meta.run_attempt)throw new ConflictException('此轮处理已停止，草案未更新');}
  if(!p||p.revision!==revision)throw new ConflictException('草案已被修改或审核，请刷新后再调整');
  const old=await many<any>('SELECT * FROM proposal_items WHERE proposal_id=$1 ORDER BY sequence',[id],tx);
  if(old.some(i=>i.execution_status==='completed'))throw new ConflictException('已有条目执行，请另建纠正草案');
  await tx.query('INSERT INTO proposal_revisions(proposal_id,revision,snapshot,actor_id) VALUES($1,$2,$3,$4)',[id,revision,JSON.stringify({items:old,meta:p.assistant_meta}),actor.id]);
  const prior=new Map(old.map(i=>[i.payload.operation?.stable_id,i])),kept=new Set<number>();
  await tx.query('DELETE FROM proposal_items WHERE proposal_id=$1',[id]);
  for(const [index,s] of suggestions.entries()){
   const previous=prior.get(s.payload.operation?.stable_id),candidate={...s,depends_on:s.depends_on};
   const preserve=previous&&effect(previous)===effect(candidate)&&(s.depends_on||[]).every((n:number)=>kept.has(n));
   if(preserve)kept.add(index+1);
   await tx.query(`INSERT INTO proposal_items(id,proposal_id,sequence,kind,label,payload,evidence,confidence,risk_level,depends_on,target_id,base_entity_version,review_status,reviewer_id,reviewed_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,[previous?.id||randomUUID(),id,index+1,s.kind,s.label,JSON.stringify(s.payload),JSON.stringify(s.evidence),s.confidence,s.risk,JSON.stringify(s.depends_on),s.payload.target_id||null,s.payload.base_entity_version&&typeof s.payload.base_entity_version==='number'?s.payload.base_entity_version:null,preserve?previous.review_status:'pending',preserve?previous.reviewer_id:null,preserve?previous.reviewed_at:null]);
  }
  await tx.query("UPDATE proposals SET revision=revision+1,status=$2,assistant_meta=$3 WHERE id=$1",[id,suggestions.length?'pending':'completed',JSON.stringify({...p.assistant_meta,...meta,version:2})]);
  await audit(tx,actor,'assistant_draft_revision','proposal',id,{revision},{revision:revision+1,items:suggestions.length});
  if(runId)await tx.query('UPDATE ai_workspace_runs SET proposal_ids=$2 WHERE id=$1',[runId,JSON.stringify([id])]);
  return {id,revision:revision+1,preserved:kept.size};
 });
}
/** Direct field edits use the exact same rollback preview as model-generated changes. */
export async function editAssistantDraft(actor:Actor,id:string,body:any){
 const {proposal,origin,context}=await assistantDraft(actor,id,body.expected_revision);
 if(!Number.isInteger(body.expected_revision))throw new BadRequestException('需要当前草案版本');
 const operations=structuredClone(context.operations),op=operations.find((o:any)=>o.stable_id===body.item_id);
 if(!op)throw new BadRequestException('草案条目不存在');
 const payload=operationPayload(op),patch=payload.patch||payload,path=String(body.field||'');
 if(['name','title','canonical_name','summary','notes','owner_org_unit','semester_year','semester_season','deadline_spec','time_spec','location_spec'].includes(path))patch[path]=body.value;
 else if(['workspace.state','workspace.assignee_ids','workspace.allowed_tags'].includes(path)){patch.workspace={...patch.workspace,[path.split('.')[1]]:body.value};}
 else if(path.startsWith('component:')){
  const [componentId,key='text']=path.slice(10).split(':');
  if(!['text','label','state','assignee_ids','time_spec'].includes(key))throw new BadRequestException('子组件字段不可修改');
  let change=payload.component_changes?.find((c:any)=>c.id===componentId&&c.action!=='remove');
  if(!change){
   const before=proposal.items.find((i:any)=>i.payload.operation?.stable_id===op.stable_id)?.payload.before;
   const components=op.kind==='task.create'?taskPreset(payload.template_key)?.components:before?.workspace?.components;
   if(!components?.some((c:any)=>c.id===componentId))throw new BadRequestException('子组件不在本条修改中');
   change={action:'update',id:componentId,fields:{}};payload.component_changes=[...(payload.component_changes||[]),change];
  }
  change.fields={...change.fields,[key]:body.value};
 }
 else throw new BadRequestException('该字段请通过自然语言调整');
 op.payload_json=JSON.stringify(payload);op.evidence='用户在草案中直接修改了字段';
 const resources=assistantResources(origin,async()=>{}),inspected=new Map<string,any>();
 for(const operation of operations){const p=operationPayload(operation),type=operationType(operation.kind);if(p.target_id){const d=operation.kind.endsWith('.restore')?await resources.readDeleted(type,p.target_id):await resources.read(type,p.target_id);inspected.set(`${type}:${p.target_id}`,d);}for(const key of ['project','event','task','asset'])if(p[`${key}_id`])await resources.read(key,p[`${key}_id`]);}
 const accounts=await resources.all('person'),files=await resources.all('asset');await resources.all('project');await resources.all('event');await resources.all('task');
 const evidence=context.evidence+'\n用户在草案中直接修改了字段\n'+operations.map((o:any)=>o.evidence).join('\n');
 const suggestions=await previewPlan(origin,operations,inspected,resources.known,accounts,files,evidence);
 return replaceAssistantDraft(actor,id,proposal.revision,suggestions,{...proposal.assistant_meta});
}
