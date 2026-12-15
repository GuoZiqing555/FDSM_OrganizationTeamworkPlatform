import {ForbiddenException} from '@nestjs/common';
import {randomUUID} from 'node:crypto';
import type {SqlClient} from './db';
export type Role = 'admin' | 'teacher' | 'manager' | 'staff' | 'leader' | 'secretary' | 'guest';
import type {PermissionTier} from '../../../packages/organization-permissions/types';
export interface Actor { id: string; username: string; role: Role; identity?:string; display_name: string; org_unit: string | null; login_session?:string; anonymous?:boolean;
 permission_tier?:PermissionTier;
 shared_scope?:{project:string;event:string|null} }
export const anonymousActor=():Actor=>({id:null as any,username:'',role:'guest',display_name:'未登录访客',org_unit:null,anonymous:true});


export function requireRole(actor: Actor, ...roles: Role[]) {
  if (!roles.includes(actor.role) && !(actor.role==='secretary' && roles.includes('manager'))) throw new ForbiddenException('当前角色没有此操作权限');
}

export async function audit(tx: SqlClient, actor: {id:string|null}, action: string, entityType: string, entityId: string,
  beforeData: unknown = null, afterData: unknown = null, sourceId: string | null = null, proposalId: string | null = null) {
  await tx.query('INSERT INTO audit_logs(id,actor_id,action,entity_type,entity_id,before_data,after_data,source_id,proposal_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',
    [randomUUID(), actor.id, action, entityType, entityId, JSON.stringify(beforeData), JSON.stringify(afterData), sourceId, proposalId]);
}

export async function emit(tx: SqlClient, eventType: string, payload: unknown) {
  await tx.query('INSERT INTO outbox_events(id,event_type,payload) VALUES($1,$2,$3)', [randomUUID(), eventType, JSON.stringify(payload)]);
}
