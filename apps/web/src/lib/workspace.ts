import {taskStatus} from '../../../../packages/organization-assembly/catalog.cjs';
export {taskStates,taskState,taskStatus} from '../../../../packages/organization-assembly/catalog.cjs';
export const shortTaskLabel=(state:string)=>taskStatus(state).short;
export function taskHref(task:any){return `${task.event_id?`/events/${task.event_id}`:`/projects/${task.project_id}`}?task=${task.id}`;}
export function dayKey(date:Date){return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;}

export function projectTaskLabel(task:any){
  const title=Array.from(String(task?.title||'任务'));
  return title.length>6?`${title.slice(0,6).join('')}…`:title.join('');
}
