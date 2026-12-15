import type {Actor} from './security';

export function inSharedScope(actor:Actor,project:string,event:string|null){
 const scope=actor.shared_scope;
 return !scope||scope.project===project&&(!scope.event||scope.event===event);
}

export const sharedAssetLinks=`
 SELECT r.asset_id FROM asset_task_relations r JOIN tasks t ON t.id=r.task_id LEFT JOIN events e ON e.id=t.event_id
  WHERE t.project_id=$1 AND ($2::uuid IS NULL OR t.event_id=$2) AND t.deleted_at IS NULL AND (t.event_id IS NULL OR e.deleted_at IS NULL)
 UNION
 SELECT r.asset_id FROM asset_event_relations r JOIN events e ON e.id=r.event_id
  WHERE e.project_id=$1 AND ($2::uuid IS NULL OR e.id=$2) AND e.deleted_at IS NULL
 UNION
 SELECT r.asset_id FROM asset_project_relations r WHERE r.project_id=$1 AND $2::uuid IS NULL`;
