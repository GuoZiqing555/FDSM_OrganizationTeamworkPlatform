const {taskComponents}=require('../../../packages/organization-assembly/catalog.json') as {taskComponents:Record<string,{tracksProgress?:boolean}>};
const tracksState=(c:any)=>taskComponents[c.type]?.tracksProgress!==false;
const allDone=(list:any[])=>{const tasks=list.filter(tracksState);return tasks.length>0&&tasks.every(c=>c.state==='done');};
const same=(a:any,b:any)=>JSON.stringify(a)===JSON.stringify(b);

/** Apply only the transitions caused by this edit, never continuously enforce a state. */
export function applyTaskProgress(before:any,next:any,options:{uploadComponentId?:string;activity?:boolean}={}){
  if(next.components?.length===1){
    let state=next.state||before?.state||'todo';
    const old=before?.components?.length===1?before.components.map((c:any)=>({...c,state:before.state||'todo'})):before?.components||[];
    const components=next.components.map((c:any)=>({...c,state:before?.state||'todo'}));
    const manual=next.state!==undefined&&next.state!==(before?.state||'todo');
    if(!manual&&(!same(old,components)||options.activity||options.uploadComponentId)&&['todo','not_needed'].includes(state))state='in_progress';
    return {...next,state,components:components.map((c:any)=>({...c,state}))};
  }
  const previous=before?.components||[];
  const components=(next.components||[]).map((c:any)=>{
    const old=previous.find((p:any)=>p.id===c.id);
    const manual=!!old&&c.state!==old.state;
    const receivedText=c.type==='text'&&!!c.text?.trim()&&c.text!==old?.text;
    const uploaded=c.type==='upload'&&c.id===options.uploadComponentId;
    return !manual&&(receivedText||uploaded)&&['todo','not_needed',undefined].includes(c.state)?{...c,state:'in_progress'}:{...c};
  });
  let state=next.state||'todo';
  const manual=next.state!==undefined&&next.state!==(before?.state||'todo');
  const changed=!same(previous,components)||options.activity||!!options.uploadComponentId;
  if(!manual&&changed){
    if(!allDone(previous)&&allDone(components))state='done';
    else if(['todo','not_needed'].includes(state))state='in_progress';
  }
  return {...next,components,state};
}

export function bindSingleComponent(workspace:any){
  if(workspace.components?.length!==1)return workspace;
  const component=workspace.components[0];
  const ids=[...(workspace.assignee_ids||[]),...(component.assignee_ids||[])];
  return {...workspace,assignee_ids:[...new Set(ids)],components:[{...component,assignee_ids:[],state:workspace.state||'todo'}]};
}
