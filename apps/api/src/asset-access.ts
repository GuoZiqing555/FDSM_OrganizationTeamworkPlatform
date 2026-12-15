import {ForbiddenException,NotFoundException} from '@nestjs/common';
import {db,many,one,type SqlClient} from './db';
import type {Actor} from './security';
import {sharedAssetLinks} from './shared-scope';
import {examFileAccess} from './exam-file-access';
import {policyAllows,customResourcePolicy} from './resource-permissions';
import {filterTasks} from './task-features';
import {organizationPermissionCheck} from './organization-permissions';

async function readableAssets(actor:Actor,assets:any[],tx:SqlClient){
 if(!assets.length)return [];
 const ids=[...new Set<string>(assets.map(a=>a.id))];
 const inScope=actor.shared_scope?new Set((await many<{asset_id:string}>(`SELECT asset_id FROM (${sharedAssetLinks}) permitted
  WHERE asset_id=ANY($3::uuid[])`,[actor.shared_scope.project,actor.shared_scope.event,ids],tx)).map(row=>row.asset_id)):null;
 const newUploads=inScope?assets.filter(asset=>asset.created_by===actor.id&&!inScope.has(asset.id)).map(asset=>asset.id):[];
 const alreadyLinked=newUploads.length?new Set((await many<{asset_id:string}>(`
  SELECT asset_id FROM asset_task_relations WHERE asset_id=ANY($1::uuid[])
  UNION SELECT asset_id FROM asset_event_relations WHERE asset_id=ANY($1::uuid[])
  UNION SELECT asset_id FROM asset_project_relations WHERE asset_id=ANY($1::uuid[])`,[newUploads],tx)).map(row=>row.asset_id)):null;
 const exam=await examFileAccess(actor,ids,tx);
 const rules=actor.role==='admin'?[]:await many<any>(`
  SELECT r.asset_id,t.workspace FROM asset_task_relations r JOIN tasks t ON t.id=r.task_id WHERE r.asset_id=ANY($1::uuid[])
  UNION ALL SELECT asset_id,jsonb_build_object('allowed_tags',allowed_tags) FROM asset_retained_task_rules WHERE asset_id=ANY($1::uuid[])`,[ids],tx);
 const allowed=new Set(rules.length?await filterTasks(actor,rules,tx):[]);
 const denied=new Set(rules.filter(rule=>!allowed.has(rule)).map(rule=>rule.asset_id));
 const visible=[];
 for(const asset of assets){
  if(inScope&&!inScope.has(asset.id)&&(asset.created_by!==actor.id||alreadyLinked?.has(asset.id)))continue;
  if(exam.get(asset.id)===false||denied.has(asset.id))continue;
  if(!await policyAllows(asset.view_policy,actor,false,tx))continue;
  visible.push({asset,exam_default:exam.has(asset.id)});
 }
 return visible;
}
export async function assertAssetView(actor:Actor,id:string,tx:SqlClient=db){
 const asset=await one<any>('SELECT * FROM assets WHERE id=$1 AND deleted_at IS NULL',[id],tx);
 if(!asset||!(await readableAssets(actor,[asset],tx)).length)throw new NotFoundException('资料不存在或无权查看');
 return asset;
}
export async function assertAssetEdit(actor:Actor,id:string,tx:SqlClient=db){
 const row=await assertAssetView(actor,id,tx);
 if(!await policyAllows(row.edit_policy,actor,true,tx))throw new ForbiddenException('没有编辑此文件的权限');
}
export async function filterVisibleAssets(actor:Actor,assets:any[],tx:SqlClient=db){
 return (await readableAssets(actor,assets,tx)).map(({asset,exam_default})=>{
  const {share_token,view_policy,edit_policy,exam_view_override,...safe}=asset;
  return {...safe,permissions_restricted:exam_default||customResourcePolicy(view_policy,edit_policy)};
 });
}

export async function listAssets(actor:Actor){
  const rows=await many<any>('SELECT a.*,v.version_no,v.mime FROM assets a LEFT JOIN asset_versions v ON v.id=a.current_version_id WHERE a.deleted_at IS NULL ORDER BY a.created_at DESC');
  const [visible,canDelete]=await Promise.all([filterVisibleAssets(actor,rows),organizationPermissionCheck(actor,'asset_delete')]);
  return visible.map(asset=>({...asset,can_delete:canDelete({ownerId:asset.created_by})}));
}
