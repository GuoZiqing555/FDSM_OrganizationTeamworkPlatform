const DAY=86400000;
export const localDay=(value=new Date())=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(value);
const dayNumber=(value:string)=>Date.parse(`${value}T00:00:00Z`)/DAY;
export function taskDue(task:any,event:any){
 const spec=task.deadline_spec||{},eventDay=event?.time_spec?.date?.value;
 if(spec.mode==='relative'&&!spec.locked){const timestamp=(dayNumber(eventDay)+Number(spec.offset_days||0))*DAY;return Number.isFinite(timestamp)?new Date(timestamp).toISOString().slice(0,10):null;}
 if(['event','inherit'].includes(spec.mode))return eventDay||spec.effective_date||spec.date?.value||null;
 return spec.date?.value||spec.effective_date||null;
}
const stateNames:Record<string,string>={todo:'待办',in_progress:'正在进行',done:'已完成',not_needed:'暂不考虑'};
export function briefingGroups(projects:any[],events:any[],tasks:any[],actorId?:string,today=localDay()){
 const eventMap=new Map(events.map(e=>[e.id,e]));
 const projectMap=new Map(projects.map(p=>[p.id,p]));
 const groups=new Map<string,any>();
 for(const event of events)groups.set(event.id,{project:projectMap.get(event.project_id)?.name||'当前项目',project_id:event.project_id,event:title(event),event_id:event.id,date:event.time_spec?.date?.value||null,certainty:event.time_spec?.date?.certainty||'unknown',location:event.location_spec?.value||null,tasks:[]});
 for(const task of tasks){
  if(task.deleted_at)continue;
  const event=eventMap.get(task.event_id),key=task.event_id||`project:${task.project_id}`;
  if(!groups.has(key))groups.set(key,{project:projectMap.get(task.project_id)?.name||task.project_name||'当前项目',project_id:task.project_id,event:event?title(event):task.event_name||'项目任务',event_id:task.event_id||null,date:event?.time_spec?.date?.value||null,tasks:[]});
  const state=task.workspace?.state||'todo',deadline=taskDue(task,event),days=deadline?dayNumber(deadline)-dayNumber(today):null;
  const components=task.workspace?.components||[];
  const mine=!!actorId&&[task.assignee_account_id,...(task.workspace?.assignee_ids||[]),...components.flatMap((c:any)=>c.assignee_ids||[])].includes(actorId);
  const active=!['done','not_needed'].includes(state);
  groups.get(key).tasks.push({id:task.id,title:title(task),template:task.workspace?.template_key||task.template_key,category:task.workspace?.category,state:stateNames[state]||state,deadline,deadline_certainty:task.deadline_spec?.date?.certainty||event?.time_spec?.date?.certainty||'unknown',days_to_deadline:days,mine,assignees:task.assignee_names,attention:active&&days!==null&&days<=7?(days<0?'已逾期':'近期截止'):null,
   notes:components.filter((c:any)=>c.text?.trim()).map((c:any)=>({label:c.label,text:c.text.slice(0,600)})).slice(0,6),
   pending_reviews:(task.review_rounds||[]).filter((r:any)=>r.status==='pending').map((r:any)=>({status:r.status,reviewers:r.recipients?.map((p:any)=>({name:p.display_name,decision:p.decision}))}))});
 }
 return [...groups.values()].map(group=>({...group,counts:group.tasks.reduce((counts:any,t:any)=>{counts[t.state]=(counts[t.state]||0)+1;return counts;},{}),tasks:group.tasks.sort((a:any,b:any)=>Number(!!b.attention)-Number(!!a.attention)||(a.deadline||'9999').localeCompare(b.deadline||'9999'))}));
}
function title(v:any){return v?.name||v?.canonical_name||v?.title||'未命名';}
export function activityChanges(before:any,after:any){
 const result:any[]=[];
 const add=(label:string,a:any,b:any)=>{if(b!==undefined&&JSON.stringify(a)!==JSON.stringify(b))result.push({field:label,before:typeof a==='string'?a.slice(0,500):a,after:typeof b==='string'?b.slice(0,500):b});};
 add('名称',before?.title||before?.name||before?.canonical_name,after?.title||after?.name||after?.canonical_name);
 add('状态',before?.workspace?.state,after?.workspace?.state);
 add('截止日期',before?.deadline_spec?.date?.value||before?.deadline_spec?.effective_date,after?.deadline_spec?.date?.value||after?.deadline_spec?.effective_date);
 add('活动日期',before?.time_spec?.date?.value,after?.time_spec?.date?.value);
 add('地点',before?.location_spec?.value,after?.location_spec?.value);
 for(const c of after?.workspace?.components||[]){const old=before?.workspace?.components?.find((item:any)=>item.id===c.id);if(c.type==='text'||c.type==='check')add(c.label,old?.text,c.text);}
 return {items:result.slice(0,8),truncated:result.length>8};
}
export function secretaryDigest(details:any[],today=new Date()){
 const projects=new Map(),events=new Map(),tasks=new Map();
 for(const d of details){
  if(!d||d.deleted_at)continue;
  if(Array.isArray(d.events)){projects.set(d.id,d);for(const event of d.events)if(!event.deleted_at)events.set(event.id,{...event,project_id:event.project_id||d.id});}
  else if(Array.isArray(d.tasks)&&d.canonical_name)events.set(d.id,d);
  else if(d.title&&d.workspace)tasks.set(d.id,d);
  for(const task of d.tasks||[])if(!task.deleted_at)tasks.set(task.id,task);
 }
 const groups=briefingGroups([...projects.values()],[...events.values()],[...tasks.values()],undefined,localDay(today));
 return {as_of:localDay(today),group_count:groups.length,groups:groups.slice(0,30).map(g=>({...g,task_count:g.tasks.length,tasks:g.tasks.slice(0,40),truncated:g.tasks.length>40})),truncated:groups.length>30};
}
