import {isVenueTask,taskBinding} from '../../../../packages/organization-assembly/catalog.cjs';
type Task = {id:string;title:string;deleted_at?:unknown;notes?:string;assignee_account_id?:string;workspace?:any};
type Template = {key:string;name:string;category:string};

const categoryOrder = ['模板','基本','前期准备','物料','人员','后期'];

function taskCategory(task:Task,templates:Template[]){
  const saved = task.workspace?.category;
  if(typeof saved==='string'&&saved.trim())return saved.trim();
  const key = task.workspace?.template_key;
  const template = templates.find(item=>item.key===key);
  if(template)return template.category;
  if(/^(person-\d+)$/.test(key||'')||['lecturer','leaders'].includes(key))return '人员';
  if(/^(material-\d+)$/.test(key||'')||['namecards','poster'].includes(key))return '物料';
  // Names shared by several categories (for example 空白任务) do not identify a group.
  const matches = new Set(templates.filter(item=>item.name===task.title).map(item=>item.category));
  return matches.size===1?[...matches][0]:'未分类';
}

export function onsiteTasks(tasks:Task[],templates:Template[],category:'人员'|'物料') {
  return tasks.filter(task=>!task.deleted_at&&taskCategory(task,templates)===category);
}
export function groupEventTasks<T extends Task>(tasks:T[],templates:Template[]){
  const groups = new Map<string,T[]>();
  for(const task of tasks){
    if(task.deleted_at)continue;
    const category = taskCategory(task,templates);
    const group = groups.get(category);
    if(group)group.push(task);
    else groups.set(category,[task]);
  }
  const rank = (category:string)=>category==='未分类'?categoryOrder.length+1:
    categoryOrder.includes(category)?categoryOrder.indexOf(category):categoryOrder.length;
  return [...groups].sort(([left],[right])=>rank(left)-rank(right))
    .map(([category,tasks])=>({category,tasks}));
}
export function taskRecords(task:Task) {
  const records=(task.workspace?.components||[]).filter((c:any)=>['text','check'].includes(c.type)&&String(c.text||'').trim()).map((c:any)=>({id:c.id,label:c.label||'',text:String(c.text).trim()}));
  if(task.notes?.trim()&&!records.some((r:any)=>r.text===task.notes!.trim()))records.push({id:'notes',label:'备注',text:task.notes.trim()});
  return records as {id:string;label:string;text:string}[];
}
export function taskPeople(task:Task):string[] {
  return Array.from(new Set<string>([...(task.workspace?.assignee_ids??[task.assignee_account_id].filter(Boolean)),...(task.workspace?.components||[]).flatMap((c:any)=>c.assignee_ids||[])]));
}
export function eventLocation(event:any) {
  const venues=(event.tasks||[]).filter((task:Task)=>!task.deleted_at&&isVenueTask(task));
  return {text:event.location_spec?.value?event.location_spec.value+(event.location_spec.certainty==='tentative'?'（暂定）':''):'地点待定',tasks:venues};
}
export function progressTaskValue(task:Task,event:any){
 const field=taskBinding(task.workspace?.template_key)?.eventField;
 if(!field)return null;
 if(field==='location'){
  const place=event?.location_spec;
  return place?.value?.trim()?place.value+(place.certainty==='tentative'?'（暂定）':''):'待定';
 }
 const spec=event?.time_spec;
 if(field==='time')return spec?.time_of_day?.start?eventSchedule(spec).time:'待定';
 const start=spec?.date?.value,end=spec?.end_date?.value;
 if(!start)return '待定';
 const format=(value:string)=>value.replaceAll('-','/');
 const tentative=spec.date.certainty==='tentative'||end&&spec.end_date.certainty==='tentative';
 return format(start)+(end&&end!==start?' — '+format(end):'')+(tentative?'（暂定）':'');
}
export function eventSchedule(spec:any={}) {
  const format=(value:string)=>{const parts=value.split('-');return `${parts[0]}年${Number(parts[1])}月${Number(parts[2])}日`;};
  const start=spec?.date?.value,end=spec?.end_date?.value;
  const date=start?`${format(start)}${end&&end!==start?` — ${format(end)}`:''}${spec.date.certainty==='tentative'?'（暂定）':''}`:'日期待定';
  const time=spec?.time_of_day||{};
  return {date,time:time.start?`${time.start}${time.end?` — ${time.end}`:''}${time.certainty==='tentative'?'（暂定）':''}`:'具体时间待定'};
}
