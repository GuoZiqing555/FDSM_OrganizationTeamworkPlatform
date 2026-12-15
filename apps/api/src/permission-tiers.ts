import type {PermissionTier,PermissionTierOption} from '../../../packages/organization-permissions/types';
import {organizationSettings} from './deployed-organization';
import type {Actor,Role} from './security';

export const tierContract=require('../../../packages/organization-permissions/catalog.cjs') as {
 tierIds:PermissionTier[];
 tierForRole:Record<Role,PermissionTier>;
 roleForTier:Record<PermissionTier,Role>;
 tierOptions:(list:PermissionTier[])=>PermissionTierOption[];
 effectiveTier:(tier:PermissionTier,active:PermissionTier[])=>PermissionTier;
 validPermissionPositionId:(id:string)=>boolean;
};

export const activePermissionTiers=()=>organizationSettings()?.permission_tiers??tierContract.tierIds;
export const permissionTierOptions=()=>tierContract.tierOptions(activePermissionTiers());

export function meetsPermissionTier(actor:Pick<Actor,'role'|'permission_tier'>,minimum:PermissionTier){
 const threshold=tierContract.tierIds.indexOf(minimum);
 const tier=tierContract.effectiveTier(actor.permission_tier??tierContract.tierForRole[actor.role],activePermissionTiers());
 return threshold>=0&&tierContract.tierIds.indexOf(tier)<=threshold;
}
