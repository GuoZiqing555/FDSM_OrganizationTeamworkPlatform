import { applyTaskProgress } from './task-progress';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException, PayloadTooLargeException } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import mammoth from 'mammoth';
import { config } from './config';
import { db, many, one, SqlClient } from './db';
import { Actor, audit, emit, requireRole } from './security';
import { readObject, openObject, removeObject, saveObjectFromQuarantine } from './storage';
import { checkOrganizationQuota,uploadPolicy } from './storage-management';
import {assertAssetView,assertAssetEdit} from './asset-access';
import { assertTaskAccess, canReviewAssignment, taskVisible } from './task-features';
import { indexMedia } from './media';
import {customResourcePolicy,editPolicy,initialViewPolicy,normalizePolicy,permissionOptions,policyAllows,requirePolicies,updatePolicies} from './resource-permissions';
import {canAccessOrganizationPermission} from './organization-permissions';

const execFileAsync = promisify(execFile);

export function normalizeFilename(name: string) {
  const decoded = Buffer.from(name, 'latin1').toString('utf8');
  return decoded.includes('\uFFFD') ? name : decoded;
}

function detectMime(name: string, buffer: Buffer) {
  const ext = path.extname(name).toLowerCase();
  const zip = buffer[0] === 0x50 && buffer[1] === 0x4b;
  const pdf = buffer.subarray(0, 5).toString() === '%PDF-';
  const png = buffer.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  const jpg = buffer[0] === 0xff && buffer[1] === 0xd8;
  if (ext === '.docx' && zip) return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  if (ext === '.xlsx' && zip) return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  if (ext === '.pdf' && pdf) return 'application/pdf';
  if (ext === '.png' && png) return 'image/png';
  if ((ext === '.jpg' || ext === '.jpeg') && jpg) return 'image/jpeg';
  if (ext === '.txt') return 'text/plain';
  if (ext === '.zip') return zip ? 'application/zip' : 'application/octet-stream';
  if (ext === '.doc') return 'application/msword';
  // Task uploads are deliberately format agnostic. Analysis can still use the
  // filename and the asset history when a parser is not available.
  return 'application/octet-stream';
}

type StoredUpload={asset_id:string;version_id:string};
export async function storeFile(actor: Actor, file: Express.Multer.File, existingAssetId?: string,
 afterStore?:(upload:StoredUpload,tx:SqlClient,attachNewFile:(taskId:string,componentId?:string)=>Promise<void>)=>Promise<void>,
 expectedVersionId?:string) {
  if (!file) throw new BadRequestException('请选择要上传的文件');
  if(expectedVersionId!==undefined&&!existingAssetId)throw new BadRequestException('指定原版本时需要提供文件 ID');
  if(existingAssetId)await assertAssetEdit(actor,existingAssetId);
  else requireRole(actor, 'admin', 'manager', 'teacher', 'staff');
  const size = file?.path ? (await fs.stat(file.path)).size : file?.buffer?.length || 0;
  if (!size) throw new BadRequestException('文件不能为空');
  const {max_upload_mib,max_upload_bytes}=await uploadPolicy();
  if (size > max_upload_bytes) throw new PayloadTooLargeException(`单个文件不能超过 ${max_upload_mib} MiB`);
  const filename = normalizeFilename(file.originalname);
  const hash = createHash('sha256');
  let header = file.buffer?.subarray(0,16);
  if (file.path) {
    const handle = await fs.open(file.path,'r');
    try { header=Buffer.alloc(16); await handle.read(header,0,16,0); } finally { await handle.close(); }
    for await (const chunk of createReadStream(file.path)) hash.update(chunk);
  } else hash.update(file.buffer);
  const mime = detectMime(filename, header!);
  const sha256 = hash.digest('hex');
  const key = `${randomUUID()}${path.extname(filename).toLowerCase()}`;
  const quarantineDir = path.join(config.dataDir, 'quarantine');
  await fs.mkdir(quarantineDir, { recursive: true });
  const quarantinePath = path.join(quarantineDir, key);
  if(file.path) await fs.rename(file.path,quarantinePath);
  else await fs.writeFile(quarantinePath, file.buffer, { flag: 'wx' });
  try {
    if (config.virusScanCommand) {
      try { await execFileAsync(config.virusScanCommand, [quarantinePath], { timeout: 30000 }); }
      catch { throw new BadRequestException('文件未通过安全扫描'); }
    }
    return await db.transaction(async tx => {
      await checkOrganizationQuota(tx,size);
      const assetId = existingAssetId || randomUUID();
      if (existingAssetId) {
        const existing = await one<any>('SELECT id,created_by,current_version_id FROM assets WHERE id=$1 AND deleted_at IS NULL FOR UPDATE', [existingAssetId], tx);
        if (!existing) throw new NotFoundException('资料不存在');
        await assertAssetEdit(actor,existingAssetId,tx);
        if(expectedVersionId!==undefined&&existing.current_version_id!==expectedVersionId)
          throw new ConflictException('文件已有更新版本，请重新打开后合并修改');
      } else {
        await tx.query('INSERT INTO assets(id,title,created_by,view_policy,edit_policy) VALUES($1,$2,$3,$4,$5)', [assetId, filename, actor.id,JSON.stringify(initialViewPolicy()),JSON.stringify(editPolicy())]);
      }
      await saveObjectFromQuarantine(quarantinePath, key, mime);
      const max = await one<{ max: number | null }>('SELECT max(version_no) AS max FROM asset_versions WHERE asset_id=$1', [assetId], tx);
      const versionId = randomUUID();
      const versionNo = Number(max?.max || 0) + 1;
      await tx.query('INSERT INTO asset_versions(id,asset_id,version_no,storage_key,sha256,mime,size_bytes,uploaded_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
        [versionId, assetId, versionNo, key, sha256, mime, size, actor.id]);
      await tx.query('UPDATE asset_versions SET original_filename=$2 WHERE id=$1',[versionId,filename]);
      await tx.query('UPDATE assets SET current_version_id=$2 WHERE id=$1', [assetId, versionId]);
      if (existingAssetId&&!actor.anonymous&&!['leader','guest'].includes(actor.role)) {
        const linkedTasks = await many<any>('SELECT task_id FROM asset_task_relations WHERE asset_id=$1', [assetId], tx);
        for (const linked of linkedTasks) {
          const wf = await one<any>('SELECT id,current_state FROM workflow_instances WHERE task_id=$1', [linked.task_id], tx);
          if (!wf || !['in_progress','changes_requested'].includes(wf.current_state)) continue;
          await tx.query("UPDATE workflow_instances SET current_state='in_review',version=version+1 WHERE id=$1", [wf.id]);
          await tx.query("UPDATE tasks SET lifecycle_status='active',version=version+1,updated_at=now() WHERE id=$1", [linked.task_id]);
          await tx.query('INSERT INTO workflow_history(id,workflow_id,from_state,to_state,actor_id,comment,asset_version_id) VALUES($1,$2,$3,$4,$5,$6,$7)',
            [randomUUID(), wf.id, wf.current_state, 'in_review', actor.id, '上传新文件版本，等待审核', versionId]);
          await emit(tx, 'TaskChanged', { id: linked.task_id });
        }
      }
      await audit(tx, actor, existingAssetId ? 'upload_version' : 'upload', 'asset', assetId, null,
        { title: filename, version_no: versionNo, sha256 });
      await emit(tx, 'AssetUploaded', { assetId, versionId });
      const upload={asset_id:assetId,version_id:versionId,version_no:versionNo,sha256,mime,size_bytes:size};
      // First filing belongs to creation. Only this transaction can bind the new file.
      await afterStore?.(upload, tx, async (taskId, componentId) => {
        if (existingAssetId) throw new BadRequestException('仅新建文件可在上传时归入任务');
        await assertAssetView(actor,assetId,tx);
        await recordTaskUpload(actor,taskId,upload,componentId,tx);
      });
      return upload;
    });
  } catch (error) {
    await fs.rm(quarantinePath, { force: true });
    await removeObject(key);
    throw error;
  }
}

// Proposals reference existing files, so they must pass the edit policy.
export async function attachTaskUpload(actor:Actor,taskId:string,upload:StoredUpload,componentId:string|undefined,tx:SqlClient) {
  await assertAssetEdit(actor,upload.asset_id,tx);
  return recordTaskUpload(actor,taskId,upload,componentId,tx);
}

async function recordTaskUpload(actor:Actor,taskId:string,upload:StoredUpload,componentId:string|undefined,tx:SqlClient) {
  requireRole(actor,'admin','manager','teacher','staff');
  await tx.query('SELECT id FROM tasks WHERE id=$1 FOR UPDATE',[taskId]);
  if(await one('SELECT version_id FROM task_upload_records WHERE task_id=$1 AND version_id=$2',[taskId,upload.version_id],tx))throw new BadRequestException('该文件版本已经在此任务的上传记录中，无需重复归档');
  await recordAssetLink(actor,upload.asset_id,'task',taskId,tx);
  const version=await one('SELECT id FROM asset_versions WHERE id=$1 AND asset_id=$2',[upload.version_id,upload.asset_id],tx);
  if(!version)throw new BadRequestException('File version not found');
    await assertTaskAccess(actor,taskId,true,tx);
    const freshTask=await one<any>('SELECT workspace FROM tasks WHERE id=$1 FOR UPDATE',[taskId],tx);
    if(componentId&&!freshTask.workspace.components?.some((c:any)=>c.id===componentId&&c.type==='upload'))throw new BadRequestException('上传组件已移除，请重新选择');
    const uploadComponents=(freshTask.workspace.components||[]).filter((c:any)=>c.type==='upload');
    if(!uploadComponents.length)throw new BadRequestException('此任务没有上传文件组件，请先在编辑任务中添加');
    if(!componentId&&uploadComponents.length>1)throw new BadRequestException('此任务有多个上传文件组件，请指定上传位置');
    const target=componentId||uploadComponents[0].id;
    await tx.query('INSERT INTO task_upload_records(task_id,version_id,component_id) VALUES($1,$2,$3)',[taskId,upload.version_id,target||null]);
    const workflow = await one<any>('SELECT id,current_state FROM workflow_instances WHERE task_id=$1',[taskId],tx);
    if (workflow && ['in_progress','changes_requested'].includes(workflow.current_state)) {
      await tx.query("UPDATE workflow_instances SET current_state='in_review',version=version+1 WHERE id=$1",[workflow.id]);
      await tx.query("UPDATE tasks SET lifecycle_status='active',version=version+1,updated_at=now() WHERE id=$1",[taskId]);
      await tx.query('INSERT INTO workflow_history(id,workflow_id,from_state,to_state,actor_id,comment,asset_version_id) VALUES($1,$2,$3,$4,$5,$6,$7)',
        [randomUUID(),workflow.id,workflow.current_state,'in_review',actor.id,'上传任务文件，等待审核',upload.version_id]);
    }
    const original=freshTask.workspace;
    const workspace=applyTaskProgress(original,original,{uploadComponentId:target,activity:true});
    workspace.state_manual=true;
    await tx.query('UPDATE tasks SET workspace=$2,version=version+1,updated_at=now() WHERE id=$1',[taskId,JSON.stringify(workspace)]);
    await audit(tx,actor,'upload_component','task',taskId,{workspace:original},{workspace,component_id:target,asset_id:upload.asset_id});
    await emit(tx,'TaskChanged',{id:taskId});
    await emit(tx,'MediaIndexRequested',{assetId:upload.asset_id,versionId:upload.version_id,taskId,actorId:actor.id});
  return {id:taskId,...upload};
}

export async function uploadTaskAsset(actor: Actor, taskId: string, file: Express.Multer.File, componentId?:string) {
  requireRole(actor,'admin','manager','teacher','staff');
  if (!file) throw new BadRequestException('请选择要上传的文件');
  const task = await assertTaskAccess(actor,taskId,true);
  if (!task) throw new NotFoundException('任务不存在');

  if(componentId&&!task.workspace.components?.some((c:any)=>c.id===componentId&&c.type==='upload'))throw new BadRequestException('请先保存上传组件');
  const targets=(task.workspace.components||[]).filter((c:any)=>c.type==='upload');
  if(!targets.length)throw new BadRequestException('请先添加上传文件组件');
  if(!componentId&&targets.length>1)throw new BadRequestException('此任务有多个上传文件组件，请指定上传位置');
  const upload = await storeFile(actor,file,undefined,async (stored,tx,attachNewFile)=>{
    if ((task.workspace?.portfolio === 'photography' || (task.title && /上传照片|活动照片/.test(task.title))) && /\.(zip|rar|7z|tar|gz)$/i.test(file.originalname || ''))
      await tx.query("UPDATE assets SET asset_kind='image_set' WHERE id=$1",[stored.asset_id]);
    // Commit the file and its task visibility together, including for exams.
    await attachNewFile(taskId,componentId);
  });
  let gallery_warning:string|undefined;
  try{await indexMedia(actor,taskId,upload.asset_id,upload.version_id);if(/\.(rar|7z|tar|gz)$/i.test(file.originalname||''))gallery_warning='压缩包已保存到文件库；当前服务可自动展开 ZIP，RAR/7Z/TAR/GZ 将保留原包，待安装对应解压组件后再归档图片。';}catch(e:any){gallery_warning=`文件已保存，图片自动收录未完成：${e.message}`;}
  return {...upload,task_id:taskId,gallery_warning};
}

export async function extractText(file: Express.Multer.File, mime: string) {
  if (mime === 'text/plain') return file.buffer.toString('utf8');
  if (mime.includes('wordprocessingml')) {
    const result = await mammoth.extractRawText({ buffer: file.buffer });
    return result.value.trim();
  }
  return '';
}

export async function assetDetail(actor: Actor, id: string) {
  const asset = await assertAssetView(actor,id);
  const versions = await many('SELECT id,original_filename,version_no,sha256,mime,size_bytes,review_status,review_comment,reviewed_at,created_at FROM asset_versions WHERE asset_id=$1 ORDER BY version_no DESC', [id]);
  const projects = await many('SELECT project_id AS id FROM asset_project_relations WHERE asset_id=$1', [id]);
  const events = await many('SELECT event_id AS id FROM asset_event_relations WHERE asset_id=$1', [id]);
  const tasks = await many('SELECT t.id,t.reviewer_account_id FROM asset_task_relations r JOIN tasks t ON t.id=r.task_id WHERE r.asset_id=$1', [id]);
  const {share_token,view_policy,edit_policy,exam_view_override,...safe}=asset;
  const examDefault=!exam_view_override&&!!await one('SELECT 1 FROM exam_file_scopes WHERE asset_id=$1 LIMIT 1',[id]);
  const context={ownerId:asset.created_by};
  const [canManage,can_delete]=await Promise.all([canAccessOrganizationPermission(actor,'asset_permissions',db,context),canAccessOrganizationPermission(actor,'asset_delete',db,context)]);
  return { ...safe,share_path:'/public/assets/'+share_token,can_edit:await policyAllows(edit_policy,actor,true,db),can_delete,permissions_restricted:examDefault||customResourcePolicy(view_policy,edit_policy),can_manage_permissions:canManage,versions,relations:{projects,events,tasks} };
}

export async function assetPermissions(actor:Actor,id:string){
 return db.transaction(async tx=>{
  const row=await assertAssetView(actor,id,tx);
  const can_manage=await canAccessOrganizationPermission(actor,'asset_permissions',tx,{ownerId:row.created_by});
  const exam=!!await one('SELECT 1 FROM exam_file_scopes WHERE asset_id=$1 LIMIT 1',[id],tx);
  return {can_manage,view_policy:normalizePolicy(row.view_policy,initialViewPolicy()),edit_policy:normalizePolicy(row.edit_policy,editPolicy()),
   exam_default:exam?!row.exam_view_override:null,options:can_manage?await permissionOptions(tx):{people:[],departments:[],positions:[],tiers:[]}};
 });
}
export async function updateAssetPermissions(actor:Actor,id:string,body:any){
 requirePolicies(body);
 return db.transaction(async tx=>{
  const row=await one<any>('SELECT * FROM assets WHERE id=$1 AND deleted_at IS NULL FOR UPDATE',[id],tx);
  if(!row)throw new NotFoundException('资料不存在');
  if(!await canAccessOrganizationPermission(actor,'asset_permissions',tx,{ownerId:row.created_by}))throw new ForbiddenException('没有修改此文件权限的权限');
  const exam=!!await one('SELECT 1 FROM exam_file_scopes WHERE asset_id=$1 LIMIT 1',[id],tx);
  if(exam)await assertAssetView(actor,id,tx);
  if(body.exam_default!==undefined&&(!exam||typeof body.exam_default!=='boolean'))throw new BadRequestException('试卷权限范围无效');
  const exam_view_override=body.exam_default===undefined?row.exam_view_override:!body.exam_default;
  const {view_policy,edit_policy}=updatePolicies(body);
  await tx.query('UPDATE assets SET view_policy=$2,edit_policy=$3,exam_view_override=$4 WHERE id=$1',[id,JSON.stringify(view_policy),JSON.stringify(edit_policy),exam_view_override]);
  await audit(tx,actor,'permissions','asset',id,{view_policy:row.view_policy,edit_policy:row.edit_policy,exam_view_override:row.exam_view_override},{view_policy,edit_policy,exam_view_override});
  return {view_policy,edit_policy,exam_default:exam?!exam_view_override:null};
 });
}
export async function publicAsset(actor:Actor,token:string){if(!/^[a-f0-9]{48}$/.test(token))throw new NotFoundException('文件链接无效');const row=await one<any>('SELECT id FROM assets WHERE share_token=$1 AND deleted_at IS NULL',[token]);if(!row)throw new NotFoundException('文件不存在');await assertAssetView(actor,row.id);return {id:row.id};}
export async function publicAssetDownload(actor:Actor,token:string){const row=await publicAsset(actor,token);return streamAssetDownload(row.id,actor);}

export async function fileForDownload(id: string, actor: Actor, versionId?:string) {
  await assertAssetView(actor,id);
  const row = await one<any>('SELECT a.*,v.original_filename,v.storage_key,v.mime FROM assets a JOIN asset_versions v ON v.asset_id=a.id WHERE a.id=$1 AND v.id=COALESCE($2::uuid,a.current_version_id) AND a.deleted_at IS NULL', [id,versionId||null]);
  if (!row) throw new NotFoundException('文件不存在');
  const buffer = await readObject(row.storage_key);
  return { buffer, mime: row.mime, name: row.original_filename||row.title };
}

export async function streamAssetDownload(id:string,actor:Actor,versionId?:string) {
  await assertAssetView(actor,id);
  const row=await one<any>('SELECT a.title,v.original_filename,v.storage_key,v.mime,v.size_bytes FROM assets a JOIN asset_versions v ON v.asset_id=a.id WHERE a.id=$1 AND v.id=COALESCE($2::uuid,a.current_version_id) AND a.deleted_at IS NULL',[id,versionId||null]);
  if(!row)throw new NotFoundException('文件不存在');
  return {stream:await openObject(row.storage_key),mime:row.mime,name:row.original_filename||row.title,size:row.size_bytes};
}

export async function downloadUrl(id: string, actor: Actor) {
  await assertAssetView(actor,id);
  const row = await one<any>('SELECT a.title,v.storage_key FROM assets a JOIN asset_versions v ON v.id=a.current_version_id WHERE a.id=$1 AND a.deleted_at IS NULL', [id]);
  if (!row) throw new NotFoundException('文件不存在');
  return { url:'/api/assets/'+id+'/download', expires_in_seconds:60 };
}

export async function linkAsset(actor: Actor, assetId: string, type: 'project' | 'event' | 'task', targetId: string,
  tx: SqlClient = db, sourceId: string | null = null, proposalId: string | null = null) {
  requireRole(actor, 'admin', 'manager', 'teacher','staff');
  await assertAssetEdit(actor,assetId,tx);
  return recordAssetLink(actor,assetId,type,targetId,tx,sourceId,proposalId);
}

async function recordAssetLink(actor: Actor, assetId: string, type: 'project' | 'event' | 'task', targetId: string,
  tx: SqlClient, sourceId: string | null = null, proposalId: string | null = null) {
  if(!await one('SELECT id FROM assets WHERE id=$1 AND deleted_at IS NULL',[assetId],tx))throw new NotFoundException('文件不存在');
  for(const linked of await many<any>('SELECT t.* FROM tasks t JOIN asset_task_relations r ON r.task_id=t.id WHERE r.asset_id=$1',[assetId],tx))if(!await taskVisible(actor,linked,tx))throw new NotFoundException('文件不存在');
  if(type==='task')await assertTaskAccess(actor,targetId,true,tx);
  const tables = { project: ['asset_project_relations','project_id','projects'], event: ['asset_event_relations','event_id','events'], task: ['asset_task_relations','task_id','tasks'] } as const;
  const [table, column, targetTable] = tables[type];
  const target = await one(`SELECT id FROM ${targetTable} WHERE id=$1 AND deleted_at IS NULL`, [targetId], tx);
  if (!target) throw new NotFoundException('关联对象不存在');
  if(type==='event'&&!await one('SELECT e.id FROM events e JOIN projects p ON p.id=e.project_id WHERE e.id=$1 AND p.deleted_at IS NULL',[targetId],tx))throw new NotFoundException('所属项目已删除，请先恢复项目');
  await tx.query(`INSERT INTO ${table}(asset_id,${column}) VALUES($1,$2) ON CONFLICT DO NOTHING`, [assetId, targetId]);
  await audit(tx, actor, 'link', 'asset', assetId, null, { type, targetId }, sourceId, proposalId);
  if(type==='task')await emit(tx,'MediaIndexRequested',{assetId,taskId:targetId,actorId:actor.id});
  return { asset_id: assetId, type, target_id: targetId };
}

export async function suggestAssetLinks(actor: Actor, assetId: string) {
  requireRole(actor,'admin','manager','teacher');
  const asset = await assetDetail(actor,assetId);
  const version = await one<any>('SELECT * FROM asset_versions WHERE id=$1', [asset.current_version_id]);
  if (!version) return [];
  let content = '';
  if (version.mime.includes('wordprocessingml')) {
    const buffer = await readObject(version.storage_key);
    content = (await mammoth.extractRawText({ buffer })).value;
  }
  const projects = await many<any>('SELECT id,name FROM projects WHERE deleted_at IS NULL');
  const suggestions = [];
  for (const project of projects) {
    if (!asset.title.includes(project.name) && !content.includes(project.name)) continue;
    suggestions.push({ type: 'project', target_id: project.id, label: project.name, reason: '文件名或正文包含项目名称' });
    const events = await many<any>('SELECT id,canonical_name FROM events WHERE project_id=$1 AND deleted_at IS NULL', [project.id]);
    if (events.length === 1) suggestions.push({ type: 'event', target_id: events[0].id,
      label: events[0].canonical_name || `${project.name} · 未命名线下活动`, reason: '该项目当前只有一场活动，需人工确认归档' });
    const tasks = await many<any>('SELECT id,title FROM tasks WHERE project_id=$1 AND deleted_at IS NULL', [project.id]);
    for (const task of tasks) {
      const tokens = task.title.replace(/^(确定|准备|建立|制作)/, '');
      if (tokens.length >= 2 && (asset.title.includes(tokens) || content.includes(tokens)))
        suggestions.push({ type: 'task', target_id: task.id, label: task.title, reason: '文件内容与任务主题相符' });
    }
  }
  return suggestions;
}

export async function reviewAssetVersion(actor: Actor, assetId: string, versionId: string, decision: 'approved' | 'rejected', comment?: string) {
  requireRole(actor, 'admin', 'manager', 'teacher','staff');
  if (!['approved','rejected'].includes(decision)) throw new BadRequestException('审核决定无效');
  return db.transaction(async tx => {
    await assertAssetEdit(actor,assetId,tx);
    if(actor.role!=='admin') {
      const linked=await many<any>('SELECT t.reviewer_account_id FROM asset_task_relations r JOIN tasks t ON t.id=r.task_id WHERE r.asset_id=$1 AND t.deleted_at IS NULL',[assetId],tx);
      if(linked.some(task=>!canReviewAssignment(actor,task.reviewer_account_id)))
        throw new ForbiddenException('此资料关联的任务已指定其他审核者');
    }
    const version = await one<any>('SELECT * FROM asset_versions WHERE id=$1 AND asset_id=$2', [versionId, assetId], tx);
    if (!version) throw new NotFoundException('文件版本不存在');
    if (version.review_status === decision) return { id: versionId, review_status: decision };
    if (decision === 'approved') await tx.query("UPDATE asset_versions SET review_status='superseded' WHERE asset_id=$1 AND review_status='approved'", [assetId]);
    await tx.query('UPDATE asset_versions SET review_status=$2,review_comment=$3,reviewed_by=$4,reviewed_at=now() WHERE id=$1',
      [versionId, decision, comment || null, actor.id]);
    await tx.query('UPDATE assets SET status=$2 WHERE id=$1', [assetId, decision]);
    const linkedTasks = await many<any>('SELECT task_id FROM asset_task_relations WHERE asset_id=$1', [assetId], tx);
    for (const linked of linkedTasks) {
      const wf = await one<any>('SELECT id,current_state FROM workflow_instances WHERE task_id=$1', [linked.task_id], tx);
      if (!wf || wf.current_state !== 'in_review') continue;
      if (decision === 'rejected') {
        await tx.query("UPDATE workflow_instances SET current_state='changes_requested',version=version+1 WHERE id=$1", [wf.id]);
        await tx.query('UPDATE tasks SET version=version+1,updated_at=now() WHERE id=$1', [linked.task_id]);
        await tx.query('INSERT INTO workflow_history(id,workflow_id,from_state,to_state,actor_id,comment,asset_version_id) VALUES($1,$2,$3,$4,$5,$6,$7)',
          [randomUUID(), wf.id, 'in_review', 'changes_requested', actor.id, comment || '文件版本审核退回', versionId]);
        await emit(tx, 'TaskChanged', { id: linked.task_id });
      }
    }
    await audit(tx, actor, `asset_version_${decision}`, 'asset', assetId, version, { ...version, review_status: decision, review_comment: comment || null });
    return { id: versionId, review_status: decision };
  });
}
