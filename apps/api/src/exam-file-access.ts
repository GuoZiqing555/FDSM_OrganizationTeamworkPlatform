import {many,SqlClient} from './db';
import {Actor} from './security';
import {organizationPermissionCheck} from './organization-permissions';

export async function examFileAccess(actor:Actor,assetIds:string[],tx:SqlClient){
 const access=new Map<string,boolean>();
 if(!assetIds.length)return access;
 const scopes=await many<{asset_id:string;created_by:string|null}>(`
  SELECT DISTINCT s.asset_id,a.created_by FROM exam_file_scopes s JOIN assets a ON a.id=s.asset_id
  WHERE s.asset_id=ANY($1::uuid[]) AND NOT a.exam_view_override`,[assetIds],tx);
 if(!scopes.length)return access;
 const check=await organizationPermissionCheck(actor,'exam_view',tx);
 for(const {asset_id,created_by} of scopes)access.set(asset_id,check({ownerId:created_by}));
 return access;
}
