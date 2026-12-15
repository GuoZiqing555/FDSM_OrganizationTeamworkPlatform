import {BadRequestException} from '@nestjs/common';
import type {Actor} from './security';
import type {SqlClient} from './db';
import {semesterStructure} from './semester-structure';
import {managedOrganization} from './deployed-organization';
import {meetsPermissionTier,permissionTierOptions,tierContract} from './permission-tiers';
import {activePermissionAppointments,permissionPeople} from './organization-permissions';
import {reconcileResourceScopes} from '../../../packages/organization-permissions/resource-scope.cjs';
import type {PermissionTier} from '../../../packages/organization-permissions/types';

export type PermissionMode='public'|'authenticated'|'restricted';
export type ResourcePolicy={mode:PermissionMode;departments:string[];account_ids:string[];position_ids?:string[];minimum?:PermissionTier};
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const empty=(mode:PermissionMode):ResourcePolicy=>({mode,departments:[],account_ids:[]});
export const initialViewPolicy=()=>empty('authenticated');
export const initialDocumentViewPolicy=()=>empty(managedOrganization?'authenticated':'public');
export const documentEditPolicy=()=>empty('authenticated');
export const editPolicy=():ResourcePolicy=>({...empty('restricted'),minimum:'standard'});

export function normalizePolicy(value:any,fallback:ResourcePolicy):ResourcePolicy{
 if(value==null)return fallback;
 if(value.tags?.length)throw new BadRequestException('请使用部门、权限等级或指定人员');
 const {mode,minimum}=value;
 if(!['public','authenticated','restricted'].includes(mode))throw new BadRequestException('权限范围无效');
 if(minimum!==undefined&&!tierContract.tierIds.includes(minimum))throw new BadRequestException('权限等级无效');
 const list=(v:unknown):string[]=>{
  if(v===undefined)return [];
  if(!Array.isArray(v)||v.length>200||v.some(x=>typeof x!=='string'||x.length>200))throw new BadRequestException('权限筛选内容无效');
  return [...new Set<string>(v.map(x=>x.trim()).filter(Boolean))];
 };
 const departments=list(value.departments),account_ids=list(value.account_ids).map(id=>id.toLowerCase());
 const position_ids=list(value.position_ids).map(id=>id.toLowerCase());
 if(position_ids.some(id=>!tierContract.validPermissionPositionId(id)))throw new BadRequestException('权限中的职务无效');
 if(account_ids.some(id=>!UUID.test(id)))throw new BadRequestException('权限中的人员账号无效');
 if(mode==='restricted'&&!departments.length&&!account_ids.length&&!position_ids.length&&!minimum)throw new BadRequestException('请选择权限等级或白名单人员');
 return {mode,departments,account_ids,...(position_ids.length?{position_ids}:{}),...(minimum?{minimum}:{})};
}

export function requirePolicies(body:any){
 if(!body||!body.view_policy||!body.edit_policy)throw new BadRequestException('请同时提供查看权限和编辑权限');
}

export function updatePolicies(body:any){
 let view_policy=normalizePolicy(body.view_policy,initialViewPolicy());
 let edit_policy=normalizePolicy(body.edit_policy,editPolicy());
 if(body.scope_changed!==undefined){
  if(body.scope_changed!=='view'&&body.scope_changed!=='edit')throw new BadRequestException('权限修改项无效');
  const {view,edit}=reconcileResourceScopes(view_policy,edit_policy,body.scope_changed);
  view_policy=normalizePolicy(view,initialViewPolicy());
  edit_policy=normalizePolicy(edit,editPolicy());
 }
 if(view_policy.mode!=='public'&&edit_policy.mode==='public')edit_policy.mode='authenticated';
 return {view_policy,edit_policy};
}

export async function policyAllows(policyValue:any,actor:Actor|null,edit:boolean,tx:SqlClient):Promise<boolean>{
 const policy=normalizePolicy(policyValue,edit?editPolicy():initialViewPolicy());
 if(policy.mode==='public')return true;
 if(!actor||actor.anonymous)return false;
 if(actor.role==='admin'||policy.mode!=='restricted'||policy.account_ids.includes(actor.id))return true;
 if(policy.minimum&&meetsPermissionTier(actor,policy.minimum))return true;
 if(policy.departments.length||policy.position_ids?.length){
  const appointments=await activePermissionAppointments(actor,tx);
  if(appointments.some(row=>policy.departments.includes(row.department)||
   !!row.position_id&&policy.position_ids?.includes(row.position_id)))return true;
 }
 return false;
}

export function customResourcePolicy(view:any,edit:any,document=false){
 if(document)return view?.mode!=='public'||edit?.mode!=='authenticated';
 return view?.mode!=='authenticated'||edit?.mode!=='restricted'||edit.minimum!=='standard'||
  !!(edit.departments?.length||edit.account_ids?.length||edit.position_ids?.length);
}

export async function permissionOptions(tx:SqlClient){
 const [people,structure]=await Promise.all([permissionPeople(tx),semesterStructure(undefined,tx)]);
 const departments=structure.departments.filter(row=>!row.deleted_at).map(row=>row.name);
 const positions=structure.positions.map(({id,name})=>({id,name}));
 return {people,departments,positions,tiers:permissionTierOptions()};
}
