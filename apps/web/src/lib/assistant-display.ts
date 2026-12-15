/** IDs remain in links and audit records, never in reader-facing prose. */
export function assistantDisplayText(value:unknown,links:{target_id?:string;label?:string}[]=[]){
 const names=new Map(links.filter(link=>link.target_id&&link.label).map(link=>[link.target_id!,link.label!]));
 return String(value??'').replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,id=>names.get(id)||'相关事项')
   .replace(/\b(?:task_id|event_id|project_id|target_id|component_id)\s*[:=：]\s*[\w-]+/gi,'相关事项')
   .replace(/\b(?:task_id|event_id|project_id|target_id|component_id)\s*[:=：]\s*/gi,'')
   .replace(/\b(?:task|event|project|component)[_-][0-9a-f]{8,}\b/gi,'相关事项');
}
