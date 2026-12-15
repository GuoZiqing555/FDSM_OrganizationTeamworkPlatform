import {fingerprint} from './assistant-contract';
import {reorderEvents,saveEventAgenda,restore} from './work';
import {submitTaskReview,withdrawTaskReview,actOnTaskReview} from './task-review';
import {createDocument,renameDocument,copyDocument,bindDocument,publishSurvey,deleteDocument,restoreDocument} from './online-documents';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { randomUUID, createHash } from 'node:crypto';
import { db, many, one, SqlClient } from './db';
import { Actor, audit } from './security';
import {canAccessOrganizationPermission} from './organization-permissions';
import { addAgenda, addStaffing, createEvent, createProject, createTask, updateEvent, updateTask, updateProject, softDelete } from './work';
import { linkAsset, attachTaskUpload } from './assets';
import { createPersonProfile, updatePersonProfile } from './people';
import { Suggestion } from './analysis';

export async function createProposal(sourceId: string, runId: string | null, title: string, suggestions: Suggestion[], meta:any={}) {
  return db.transaction(async tx => {
    if(meta.run_id){const run=await one<any>('SELECT status,attempt FROM ai_workspace_runs WHERE id=$1 FOR UPDATE',[meta.run_id],tx);if(run?.status!=='running'||run.attempt!==meta.run_attempt)throw new ConflictException('此轮处理已停止，草案未发布');}
    const id = randomUUID();
    await tx.query('INSERT INTO proposals(id,source_id,title,ai_run_id,assistant_meta) VALUES($1,$2,$3,$4,$5)', [id, sourceId, title, runId,JSON.stringify(meta)]);
    for (const [index, item] of suggestions.entries()) {
      await tx.query(`INSERT INTO proposal_items(id,proposal_id,sequence,kind,label,payload,evidence,confidence,risk_level,depends_on,target_id,base_entity_version)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [randomUUID(), id, index + 1, item.kind, item.label, JSON.stringify(item.payload), JSON.stringify(item.evidence),
          item.confidence, item.risk, JSON.stringify(item.depends_on), item.payload.target_id || null, typeof item.payload.base_entity_version==='number'?item.payload.base_entity_version:null]);
    }
    if(meta.run_id)await tx.query('UPDATE ai_workspace_runs SET proposal_ids=$2 WHERE id=$1',[meta.run_id,JSON.stringify([id])]);
    return { id, item_count: suggestions.length };
  });
}

export async function listProposals(actor: Actor) {
  const ownOnly = !await canAccessOrganizationPermission(actor,'proposal_review');
  if(ownOnly&&(actor.anonymous||['leader','guest'].includes(actor.role)))return [];
  return many(`SELECT p.*,s.analysis_mode,
    (SELECT count(*)::int FROM proposal_items i WHERE i.proposal_id=p.id) AS item_count,
    (SELECT count(*)::int FROM proposal_items i WHERE i.proposal_id=p.id AND i.review_status IN ('pending','deferred')) AS pending_count
    FROM proposals p JOIN sources s ON s.id=p.source_id WHERE ($1::boolean=false OR s.created_by=$2) ORDER BY p.created_at DESC`, [ownOnly,actor.id]);
}

export async function proposalDetail(actor: Actor, id: string) {
  const proposal = await one<any>('SELECT p.*,s.title AS source_title,s.analysis_mode FROM proposals p JOIN sources s ON s.id=p.source_id WHERE p.id=$1', [id]);
  if (!proposal) throw new NotFoundException('建议不存在');
  if (!await canAccessOrganizationPermission(actor,'proposal_review')) {
    const own = await one<any>('SELECT id FROM sources WHERE id=$1 AND created_by=$2',[proposal.source_id,actor.id]);
    if (!own) throw new NotFoundException('建议不存在');
  }
  const items = await many('SELECT * FROM proposal_items WHERE proposal_id=$1 ORDER BY sequence', [id]);
  return { ...proposal, items };
}

async function refreshStatus(tx: SqlClient, proposalId: string) {
  const items = await many<any>('SELECT review_status,execution_status FROM proposal_items WHERE proposal_id=$1', [proposalId], tx);
  const status = items.some(x => x.execution_status === 'conflicted') ? 'conflicted'
    : items.some(x => ['pending','deferred'].includes(x.review_status)) ? (items.some(x => !['pending','deferred'].includes(x.review_status)) ? 'partially_reviewed' : 'pending')
    : items.some(x => x.execution_status === 'pending' && x.review_status === 'accepted') ? 'reviewed' : 'completed';
  await tx.query('UPDATE proposals SET status=$2 WHERE id=$1', [proposalId, status]);
}

export async function reviewItem(actor: Actor, itemId: string, decision: 'accepted' | 'rejected' | 'deferred', modifiedPayload?: any, expectedRevision?:number) {
  return db.transaction(async tx => {
    const item = await one<any>('SELECT i.*,p.source_id FROM proposal_items i JOIN proposals p ON p.id=i.proposal_id WHERE i.id=$1', [itemId], tx);
    if (!item) throw new NotFoundException('建议项不存在');
    await reviewAccess(actor,item.source_id,tx);
    await lockRevision(tx,item.proposal_id,expectedRevision);
    const currentItem=await one<any>('SELECT * FROM proposal_items WHERE id=$1',[itemId],tx);if(!currentItem)throw new ConflictException('Draft changed');Object.assign(item,currentItem);
    const source=await one<any>('SELECT kind FROM sources WHERE id=$1',[item.source_id],tx);
    if(source?.kind==='assistant_workspace'&&modifiedPayload!==undefined)throw new BadRequestException('请在 AI 工作区重新描述修改要求，系统会重新生成真实前后对照');
    if (item.execution_status === 'completed') throw new ConflictException('建议项已执行');
    const payload = modifiedPayload ?? item.payload;
    await tx.query('UPDATE proposal_items SET review_status=$2,payload=$3,reviewer_id=$4,reviewed_at=now() WHERE id=$1',
      [itemId, decision, JSON.stringify(payload), actor.id]);
    await audit(tx, actor, `proposal_${decision}`, 'proposal_item', itemId, item, { ...item, payload, review_status: decision }, item.source_id, item.proposal_id);
    await refreshStatus(tx, item.proposal_id);
    return { id: itemId, review_status: decision, payload };
  });
}

export async function batchReview(actor: Actor, proposalId: string, ids: string[], decision: 'accepted' | 'rejected', expectedRevision?:number) {
  if (!ids.length || new Set(ids).size !== ids.length) throw new BadRequestException('请选择不重复的建议项');
  return db.transaction(async tx => {
    const proposal = await one<any>('SELECT source_id FROM proposals WHERE id=$1', [proposalId], tx);
    if (!proposal) throw new NotFoundException('建议不存在');
    await reviewAccess(actor,proposal.source_id,tx);
    await lockRevision(tx,proposalId,expectedRevision);
    const items = [];
    for (const id of ids) {
      const item = await one<any>('SELECT * FROM proposal_items WHERE id=$1 AND proposal_id=$2', [id,proposalId], tx);
      if (!item) throw new BadRequestException('建议项不属于此批次');
      if (item.execution_status === 'completed') throw new ConflictException('建议项已执行');
      if (decision === 'accepted' && item.risk_level === 'high') throw new BadRequestException('高风险建议必须逐条审核');
      items.push(item);
    }
    for (const item of items) {
      await tx.query('UPDATE proposal_items SET review_status=$2,reviewer_id=$3,reviewed_at=now() WHERE id=$1', [item.id,decision,actor.id]);
      await audit(tx,actor,`proposal_${decision}`,'proposal_item',item.id,item,{...item,review_status:decision},proposal.source_id,proposalId);
    }
    await refreshStatus(tx,proposalId);
    return items.map(item => ({id:item.id,review_status:decision,payload:item.payload}));
  });
}

/** Accept and execute a selection in one user action. Dependencies are included
 * recursively so a child can never be executed without its prerequisites. */
export function acceptAndExecute(actor: Actor, proposalId: string, ids: string[]|undefined, idempotencyKey: string, expectedRevision?: number) {
  if(ids!==undefined&&(!ids.length||new Set(ids).size!==ids.length||ids.some(id=>typeof id!=='string')))throw new BadRequestException('请选择有效的建议项');
  return executeProposal(actor,proposalId,idempotencyKey,expectedRevision,ids??'all');
}

function ref(payload: any, key: string, created: Map<number, string>) {
  if (payload[`${key}_id`]) return payload[`${key}_id`];
  if (payload[`${key}_ref`]) return created.get(Number(payload[`${key}_ref`]));
  return undefined;
}

function dependencies(item:any):number[]{
  const refs=['project_ref','event_ref','task_ref','target_ref'].map(key=>item.payload?.[key]).filter(value=>value!==undefined&&value!==null);
  return [...new Set([...(item.depends_on||[]),...refs].map(Number))];
}

// A template can change through its children without incrementing the project version.
export async function proposalCollectionFingerprint(type:'project'|'event',id:string,tx:SqlClient){
  const tasks=await many<any>(`SELECT id,version,deleted_at FROM tasks WHERE ${type==='project'?'project_id':'event_id'}=$1 ORDER BY id`,[id],tx);
  const events=type==='project'?await many<any>('SELECT id,version,sort_order,deleted_at FROM events WHERE project_id=$1 ORDER BY id',[id],tx):[];
  return createHash('sha256').update(JSON.stringify({tasks,events})).digest('hex');
}

export async function applyProposalOperation(origin:Actor,item:any,created:Map<number,string>,tx:SqlClient,sourceId:string|null=null,proposalId:string|null=null,preview=false) {
  const payload=item.payload;
  if(payload.target_ref)item={...item,target_id:created.get(Number(payload.target_ref))};
  const documentBinding=async()=>{
    const task_id=ref(payload,'task',created);let component_id=payload.component_id;
    if(task_id&&!component_id){const task=await one<any>('SELECT workspace FROM tasks WHERE id=$1',[task_id],tx);const components=task?.workspace?.components?.filter((c:any)=>c.type==='document')||[];if(components.length!==1)throw new BadRequestException('请明确要绑定哪个在线文档组件');component_id=components[0].id;}
    return {...payload,task_id,component_id};
  };
      let value: any;
      if(item.kind==='project.reorder'){await reorderEvents(origin,item.target_id,{event_ids:payload.event_ids,expected_order:payload.before.event_ids},tx);value={id:item.target_id};
      } else if(item.kind==='event.agenda'){await saveEventAgenda(origin,item.target_id,{items:payload.items,expected_version:item.base_entity_version},tx);value={id:item.target_id};
      } else if(item.kind==='task.submit_review'){await submitTaskReview(origin,item.target_id,payload,tx);value={id:item.target_id};
      } else if(item.kind==='task.withdraw_review'){await withdrawTaskReview(origin,item.target_id,payload.round_id,tx);value={id:item.target_id};
      } else if(item.kind==='task.review'){await actOnTaskReview(origin,item.target_id,payload.round_id,payload,tx);value={id:item.target_id};
      } else if(item.kind==='document.create'){value=await createDocument(origin,await documentBinding(),tx);
      } else if(item.kind==='document.rename'){value=await renameDocument(origin,item.target_id,payload,tx);
      } else if(item.kind==='document.copy'){value=await copyDocument(origin,item.target_id,tx);if(payload.title)await renameDocument(origin,value.id,{title:payload.title},tx);if(payload.task_id!==undefined||payload.task_ref)await bindDocument(origin,value.id,await documentBinding(),tx);
      } else if(item.kind==='document.bind'){value=await bindDocument(origin,item.target_id,await documentBinding(),tx);
      } else if(item.kind==='document.publish'){await publishSurvey(origin,item.target_id,{published:payload.action==='publish'},tx);value={id:item.target_id};
      } else if(item.kind==='document.delete'){await deleteDocument(origin,item.target_id,tx);value={id:item.target_id};
      } else if(item.kind==='document.restore'){value=await restoreDocument(origin,item.target_id,tx);
      } else if(item.kind.endsWith('.restore')){value=await restore(origin,item.kind.split('.')[0] as any,item.target_id,tx);
      } else if(item.kind==='asset.delete'){value=await softDelete(origin,'asset',item.target_id,tx);
      } else if (item.kind === 'project.create') {
        value = await createProject(origin, payload, tx, sourceId, proposalId);
      } else if (item.kind === 'event.create') {
        const projectId = ref(payload, 'project', created);
        if (!projectId) throw new ConflictException('活动依赖的项目尚未执行');
        value = await createEvent(origin, { ...payload, project_id: projectId }, tx, sourceId, proposalId);
      } else if (item.kind === 'agenda.create') {
        const eventId = ref(payload, 'event', created);
        if (!eventId) throw new ConflictException('议程依赖的活动尚未执行');
        value = await addAgenda(origin, { ...payload, event_id: eventId, evidence: item.evidence }, tx, sourceId, proposalId);
      } else if (item.kind === 'staffing.create') {
        const eventId = ref(payload, 'event', created);
        if (!eventId) throw new ConflictException('岗位依赖的活动尚未执行');
        value = await addStaffing(origin, { ...payload, event_id: eventId, evidence: item.evidence }, tx, sourceId, proposalId);
      } else if (item.kind === 'task.create') {
        const projectId = ref(payload, 'project', created);
        const eventId = ref(payload, 'event', created);
        if (!projectId&&payload.project_ref) throw new ConflictException('任务依赖的项目尚未执行');
        value = await createTask(origin, { ...payload, project_id: projectId, event_id: eventId }, tx, sourceId, proposalId);
      } else if (item.kind === 'asset.link') {
        const targetId=payload.target_ref?created.get(Number(payload.target_ref)):payload.target_id;if(!targetId)throw new ConflictException('文件目标尚未创建');
        value = await linkAsset(origin,payload.asset_id,payload.target_type,targetId,tx,sourceId,proposalId);
      } else if (item.kind === 'asset.attach') {
        const targetId=ref(payload,'target',created);
        if(!targetId)throw new ConflictException('Missing upload target');
        value=await attachTaskUpload(origin,targetId,{asset_id:payload.asset_id,version_id:payload.version_id},payload.component_id,tx);
      } else if (item.kind === 'event.update') {
        value=await updateEvent(origin,item.target_id,{...payload.patch,expected_version:item.base_entity_version},tx,sourceId,proposalId);
      } else if (item.kind === 'task.update') {
        value=await updateTask(origin,item.target_id,{...payload.patch,expected_version:item.base_entity_version},tx,sourceId,proposalId);
      } else if (item.kind === 'project.update') {
        value=await updateProject(origin,item.target_id,{...payload.patch,expected_version:item.base_entity_version},tx);
      } else if (['project.delete','event.delete','task.delete'].includes(item.kind)) {
        value=await softDelete(origin,item.kind.split('.')[0] as 'project'|'event'|'task',item.target_id,tx);
      } else if (item.kind === 'person.create') {
        value = await createPersonProfile(origin,payload,tx,sourceId,proposalId);
      } else if (item.kind === 'person.update') {
        value = await updatePersonProfile(origin,item.target_id,{...payload.patch,expected_version:item.base_entity_version},tx,sourceId,proposalId);
      } else throw new BadRequestException(`不支持的建议类型：${item.kind}`);

  return value;
}

export async function executeProposal(actor: Actor, proposalId: string, idempotencyKey: string,expectedRevision?:number,selection?:string[]|'all') {
  if (!idempotencyKey) throw new BadRequestException('需要 Idempotency-Key');
  return db.transaction(async tx => {
    const scopedKey = `proposal:${proposalId}:${idempotencyKey}`;
    const proposal = await one<any>('SELECT * FROM proposals WHERE id=$1 FOR UPDATE', [proposalId], tx);
    if (!proposal) throw new NotFoundException('建议不存在');
    await reviewAccess(actor,proposal.source_id,tx);
    const old = await one<any>('SELECT response FROM idempotency_keys WHERE key=$1', [scopedKey], tx);
    if (old) return old.response;
    await lockRevision(tx,proposalId,expectedRevision);
    const origin=await one<Actor>('SELECT a.* FROM accounts a JOIN sources s ON s.created_by=a.id WHERE s.id=$1 AND a.deleted_at IS NULL',[proposal.source_id],tx);if(!origin)throw new BadRequestException('发起账号不可用');
    const items = await many<any>('SELECT * FROM proposal_items WHERE proposal_id=$1 ORDER BY sequence', [proposalId], tx);
    let selected:Set<number>|undefined;
    if(selection){
      const bySequence=new Map(items.map(item=>[Number(item.sequence),item]));
      const wanted=selection==='all'?items:items.filter(item=>selection.includes(item.id));
      if(selection!=='all'&&wanted.length!==selection.length)throw new BadRequestException('建议项不属于此批次');
      selected=new Set<number>();
      const visit=(item:any)=>{
        const sequence=Number(item.sequence);if(selected!.has(sequence))return;selected!.add(sequence);
        if(['completed','superseded'].includes(item.execution_status))return;
        for(const n of dependencies(item)){const parent=bySequence.get(n);if(!parent||!Number.isInteger(n)||n>=sequence)throw new ConflictException('前置修改顺序无效，请重新生成草案');visit(parent);}
      };
      wanted.forEach(visit);
      for(const item of items.filter(i=>selected!.has(Number(i.sequence))&&!['completed','superseded'].includes(i.execution_status))){
        const before={...item};item.review_status='accepted';
        await tx.query("UPDATE proposal_items SET review_status='accepted',reviewer_id=$2,reviewed_at=now() WHERE id=$1",[item.id,actor.id]);
        await audit(tx,actor,'proposal_accepted','proposal_item',item.id,before,{...item,review_status:'accepted'},proposal.source_id,proposalId);
      }
    }
    const accepted = items.filter(x => (!selected||selected.has(Number(x.sequence)))&&x.review_status === 'accepted' && !['completed','superseded'].includes(x.execution_status));
    const created = new Map<number, string>(items.filter(x => ['completed','superseded'].includes(x.execution_status) && x.target_id)
      .map(x => [Number(x.sequence), String(x.target_id)]));
    const completed = new Set(items.filter(x => ['completed','superseded'].includes(x.execution_status)).map(x => Number(x.sequence)));
    const results = [];
    for (const item of accepted) {
      const deps=dependencies(item);
      if (deps.some(d => !completed.has(d))) {
        await tx.query("UPDATE proposal_items SET error='前置修改尚未完成，请先处理前置项' WHERE id=$1",[item.id]);
        results.push({sequence:item.sequence,status:'blocked'});continue;
      }
      const payload = item.payload;
      let guardedConflict=false;
      for(const guard of payload.collection_guards||[]){
        if(!['project','event'].includes(guard.type))throw new BadRequestException('无效的目录校验对象');
        if(await proposalCollectionFingerprint(guard.type,guard.id,tx)!==guard.fingerprint){guardedConflict=true;break;}
      }
      for(const guard of payload.resource_guards||[]){const table=({asset:'assets',document:'online_documents'} as any)[guard.type];if(!table)throw new BadRequestException('无效的资源');const row=await one<any>(`SELECT * FROM ${table} WHERE id=$1 FOR UPDATE`,[guard.ref?created.get(guard.ref):guard.id],tx);if(!row||(guard.fingerprint?fingerprint(row)!==guard.fingerprint:(guard.type==='document'?row.revision:row.current_version_id)!==guard.version||!!row.deleted_at!==guard.deleted)){guardedConflict=true;break;}}
      for(const guard of payload.guard_versions||[]){
        const table=({project:'projects',event:'events',task:'tasks'} as Record<string,string>)[guard.type];
        if(!table)throw new BadRequestException('无效的版本校验对象');
        const current=await one<any>(`SELECT version,deleted_at FROM ${table} WHERE id=$1 FOR UPDATE`,[guard.ref?created.get(guard.ref):guard.id],tx);
        if(!current||!!current.deleted_at!==!!guard.deleted||current.version!==guard.version){guardedConflict=true;break;}
      }
      if(guardedConflict){await tx.query("UPDATE proposal_items SET execution_status='conflicted',error='内容已变化，请重新生成审批条目' WHERE id=$1",[item.id]);results.push({sequence:item.sequence,status:'conflicted'});continue;}
      if (item.target_id && item.base_entity_version !== null && !['asset','document'].includes(item.kind.split('.')[0])) {
        const table = item.kind.startsWith('event.') ? 'events' : (item.kind.startsWith('task.')||item.kind==='asset.attach') ? 'tasks' : item.kind.startsWith('person.') ? 'persons' : item.kind.startsWith('project.') ? 'projects' : null;
        if (table) {
          const current = await one<any>(`SELECT version FROM ${table} WHERE id=$1`, [item.target_id], tx);
          if (!current || current.version !== item.base_entity_version) {
            await tx.query("UPDATE proposal_items SET execution_status='conflicted',error='目标版本已变化' WHERE id=$1", [item.id]);
            results.push({ sequence: item.sequence, status: 'conflicted' });
            continue;
          }
        }
      }
      const value = await applyProposalOperation(origin,item,created,tx,proposal.source_id,proposalId);
      created.set(Number(item.sequence), value.id || value.asset_id);
      completed.add(Number(item.sequence));
      await tx.query("UPDATE proposal_items SET execution_status='completed',target_id=$2,error=NULL WHERE id=$1", [item.id, value.id || value.asset_id]);
      results.push({ sequence: item.sequence, status: 'completed', entity_id: value.id || value.asset_id });
    }
    await refreshStatus(tx, proposalId);
    const response = { proposal_id: proposalId, results };
    await tx.query('INSERT INTO idempotency_keys(key,response) VALUES($1,$2)', [scopedKey, JSON.stringify(response)]);
    return response;
  });
}

export async function rebaseProposal(actor: Actor, proposalId: string) {
  return db.transaction(async tx => {
    const proposal=await one<{source_id:string}>('SELECT source_id FROM proposals WHERE id=$1',[proposalId],tx);
    if(!proposal)throw new NotFoundException('建议不存在');
    await reviewAccess(actor,proposal.source_id,tx);
    const items = await many<any>("SELECT * FROM proposal_items WHERE proposal_id=$1 AND execution_status='conflicted' ORDER BY sequence", [proposalId], tx);
    const result = [];
    for (const item of items) {
      if(item.payload?.preview){result.push({id:item.id,status:'conflicted',message:'内容已变化，请在 AI 工作区重新生成审批条目'});continue;}
      const table = item.kind === 'event.update' ? 'events' : item.kind === 'task.update' ? 'tasks' : null;
      if (!table || !item.target_id) continue;
      const current = await one<any>(`SELECT * FROM ${table} WHERE id=$1 AND deleted_at IS NULL`, [item.target_id], tx);
      if (!current) continue;
      const field = item.kind === 'event.update' ? 'time_spec' : 'deadline_spec';
      const desired = item.payload?.patch?.[field];
      if(desired===undefined||Object.keys(item.payload?.patch||{}).some(key=>key!==field)){result.push({id:item.id,status:'conflicted'});continue;}
      if (JSON.stringify(current[field]) === JSON.stringify(desired)) {
        await tx.query("UPDATE proposal_items SET execution_status='superseded',error='当前事实已满足建议' WHERE id=$1", [item.id]);
        result.push({ id:item.id, status:'superseded' });
      } else if (JSON.stringify(current[field]) === JSON.stringify(item.payload?.before?.[field])) {
        await tx.query("UPDATE proposal_items SET base_entity_version=$2,execution_status='pending',review_status='pending',error=NULL WHERE id=$1", [item.id,current.version]);
        result.push({ id:item.id, status:'needs_review' });
      } else result.push({ id:item.id, status:'conflicted' });
    }
    await refreshStatus(tx, proposalId);
    return result;
  });
}

async function reviewAccess(actor:Actor,sourceId:string,tx:SqlClient){
 if(await canAccessOrganizationPermission(actor,'proposal_review',tx))return;
 if(actor.anonymous||!['admin','teacher','secretary','manager','staff'].includes(actor.role))throw new ForbiddenException('没有审批权限');
 const source=await one<{created_by:string}>('SELECT created_by FROM sources WHERE id=$1',[sourceId],tx);
 if(source?.created_by!==actor.id)throw new NotFoundException('审批表不存在或无权审批');
}

async function lockRevision(tx:SqlClient,id:string,expected?:number){const p=await one<any>('SELECT revision,assistant_meta FROM proposals WHERE id=$1 FOR UPDATE',[id],tx);if(p?.assistant_meta?.version===2&&(expected===undefined||expected!==p.revision))throw new ConflictException('草案已更新，请刷新后确认最新内容');return p;}
