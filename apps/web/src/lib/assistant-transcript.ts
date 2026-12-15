/** Show every action/commentary in order. Repeated network heartbeats are only a live timer. */
export function transcriptSteps(progress:any[]){
 const seen=new Set<string>();
 return progress.flatMap(step=>{
  if(!step.provider)return [step];
  if(!['connected','streaming','buffered','retry_wait','received','failed'].includes(step.provider.phase))return [];
  // Coalesced heartbeat rows can replace a milestone. Keep that milestone once,
  // while retaining every real action and public explanation in the conversation.
  const key=step.progress_key;
  if(key&&seen.has(key))return [];
  if(key)seen.add(key);
  return [{...step,message:step.detail||step.message}];
 });
}
