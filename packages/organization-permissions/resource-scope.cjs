const {tierIds}=require('./catalog.cjs');
const modes=['restricted','authenticated','public'];
const fields=['account_ids','departments','position_ids'];
const tier=scope=>tierIds.indexOf(scope.minimum??'admin');

function reconcileResourceScopes(view,edit,changed){
 if(changed==='edit'){
  if(modes.indexOf(view.mode)>modes.indexOf(edit.mode)||view.mode==='public')return {view,edit};
  if(edit.mode!=='restricted')return {view:{...view,mode:edit.mode},edit};
  const expanded={...view,minimum:tierIds[Math.max(tier(view),tier(edit))]};
  for(const field of fields)expanded[field]=[...new Set([...(view[field]??[]),...(edit[field]??[])])];
  return {view:expanded,edit};
 }
 if(view.mode==='public')return {view,edit};
 if(edit.mode!=='restricted')return {view,edit:view.mode==='restricted'?{...view}:{...edit,mode:'authenticated'}};
 if(view.mode==='authenticated')return {view,edit};
 const narrowed={...edit,minimum:tierIds[Math.min(tier(view),tier(edit))]};
 for(const field of fields)narrowed[field]=(edit[field]??[]).filter(value=>view[field]?.includes(value));
 return {view,edit:narrowed};
}

module.exports={reconcileResourceScopes};
