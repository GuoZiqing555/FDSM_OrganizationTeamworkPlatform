export type PermissionId='contacts_view'|'showcase_view'|'showcase_manage'|'project_delete'|'proposal_review'
 |'exam_view'|'asset_delete'|'document_delete'|'asset_permissions'|'document_permissions'|'gallery_manage';
export type PermissionTier='admin'|'full'|'standard'|'basic'|'restricted';
export type PermissionTierOption={id:PermissionTier;name:string;rank:number};
export type PermissionAudience={department_ids:string[];position_ids:string[];account_ids:string[];uploader?:boolean};
export type PermissionRule={mode:'default'|'tier'|'departments'|'members'|'admins'|'everyone';minimum?:PermissionTier;department_ids?:string[];allow?:PermissionAudience;deny?:PermissionAudience};
export type OrganizationPermissions=Partial<Record<PermissionId,PermissionRule>>;
export type PermissionDefinition={id:PermissionId;name:string;detail?:string;ownerLabel?:string;minimum:PermissionTier;feature?:'ai'|'documents'|'showcase'|'images';public?:boolean;roles:string[];modes:PermissionRule['mode'][]};
