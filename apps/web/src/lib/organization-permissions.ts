import type {PermissionId,PermissionTier} from '../../../../packages/organization-permissions/types';

const tierNames:Record<PermissionTier,string>={admin:'系统管理员',full:'完全权限',standard:'正常权限',basic:'基础权限',restricted:'受限权限'};
const ordinal=['','一','二','三','四','五'];
export function permissionTierLabel(id:PermissionTier,rank?:number){
 return tierNames[id]+(rank?('（'+ordinal[rank]+'级）'):'');
}

export function organizationCan(actor:{role?:string;permissions?:Partial<Record<PermissionId,boolean>>}|null|undefined,
 permission:PermissionId,defaults:readonly string[]|'members'=[]){
 return !!actor&&(actor.permissions?.[permission]??(defaults==='members'||defaults.includes(actor.role??'')));
}
