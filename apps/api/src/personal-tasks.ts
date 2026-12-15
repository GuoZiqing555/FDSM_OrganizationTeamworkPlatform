import {taskState} from '../../../packages/organization-assembly/catalog.cjs';
export {taskState};
export function assignedTo(t:any,id:string){return !!id&&(t.assignee_account_id===id||t.workspace?.assignee_ids?.includes(id)||t.workspace?.components?.some((c:any)=>!['download','review','document'].includes(c.type)&&c.assignee_ids?.includes(id)));}
export function needsReview(t:any,id:string){return !!id&&(t.pending_review===true||(t.workflow_state==='in_review'&&t.reviewer_account_id===id));}
export function needsHandling(t:any,id:string){
 if(!id||needsReview(t,id))return false;
 const main=t.assignee_account_id===id||t.workspace?.assignee_ids?.includes(id);
 if(main&&['todo','in_progress'].includes(taskState(t)))return true;
 return !!t.workspace?.components?.some((c:any)=>!['download','review','document'].includes(c.type)&&c.assignee_ids?.includes(id)&&['todo','in_progress'].includes(c.state||'todo'));
}
