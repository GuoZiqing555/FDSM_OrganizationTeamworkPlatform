import type {PermissionTier} from './types';
type Scope={mode:'public'|'authenticated'|'restricted';minimum?:PermissionTier;departments:string[];account_ids:string[];position_ids?:string[]};
export function reconcileResourceScopes<T extends Scope>(view:T,edit:T,changed:'view'|'edit'):{view:T;edit:T};
