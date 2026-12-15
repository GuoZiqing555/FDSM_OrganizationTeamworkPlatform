import {taskPreset} from './task-catalog';

export const dateOnly=(value:any):string|null=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+'T00:00:00Z'))&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value?value:null;
export const addDays=(day:string,days:number)=>new Date(Date.parse(day+'T00:00:00Z')+days*86400000).toISOString().slice(0,10);
export const todayInShanghai=()=>new Date(Date.now()+8*3600000).toISOString().slice(0,10);
export function deadlineUnavailableReason(event:any,now=Date.now()):string{
 const start=dateOnly(event?.time_spec?.date?.value);
 if(!start)return '活动尚未设置日期，暂时不能管理 DDL';
 const end=dateOnly(event.time_spec?.end_date?.value)||start,time=event.time_spec?.time_of_day?.end;
 const cutoff=typeof time==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(time)
  ?Date.parse(`${end}T${time}:00+08:00`):Date.parse(`${addDays(end,1)}T00:00:00+08:00`);
 return ['completed','archived'].includes(event.status)||now>=cutoff?'活动已经结束，不能再管理 DDL':'';
}
export function manualDeadline(spec:any={}){return spec.manual===true||spec.locked===true||spec.source!=='recommendation'&&['absolute','relative'].includes(spec.mode);}
export function sameDeadlineRule(a:any={},b:any={}){
 const rule=(s:any)=>({mode:s.mode||'event',date:s.mode==='absolute'?s.date:undefined,offset_days:s.mode==='relative'?s.offset_days:undefined,locked:!!s.locked});
 return JSON.stringify(rule(a))===JSON.stringify(rule(b));
}
export type DeadlineRule={early:number;late:number;anchor:'first_offline'|'event'|'end';reason:string;workday?:boolean};
/** Offsets are calendar days; administrative steps are then moved to a workday. */
export function deadlineRule(task:any):DeadlineRule|null{
 const key=task.workspace?.template_key,template=taskPreset(key);
 const name=template?.name||task.title||'',category=task.workspace?.category||template?.category;
 if(key==='upload'||task.workspace?.auto_after_event||/^(上传照片|活动照片|照片)$/.test(name))return null;
 if(key==='plan'||name==='策划案')return {early:-28,late:-14,anchor:'first_offline',reason:'首场线下活动前 2–4 周完成策划'};
 if(['initiation','outreach','filing'].includes(key))return {early:-21,late:-7,anchor:'event',reason:'提前 1–3 周完成联络与报批',workday:true};
 if(['venue','date','time','transport','accommodation'].includes(key))return {early:-14,late:-7,anchor:'event',reason:'提前 1–2 周确定活动安排'};
 if(key==='security')return {early:-7,late:-1,anchor:'event',reason:'提前 1–7 天办理，避开非工作日',workday:true};
 if(key==='insurance')return {early:-7,late:-2,anchor:'event',reason:'提前 2–7 天办妥保险'};
 if(['registration','notice'].includes(key))return {early:-14,late:-3,anchor:'event',reason:'提前 3–14 天通知或开放报名'};
 if(['lecturer','leaders'].includes(key))return {early:-21,late:-7,anchor:'event',reason:'提前 1–3 周确认嘉宾'};
 if(category==='人员')return {early:-10,late:-3,anchor:'event',reason:'提前 3–10 天确认现场分工'};
 if(['poster','material-11','material-12','material-board','material-kt','material-exam'].includes(key))return {early:-14,late:-3,anchor:'event',reason:'提前 3–14 天留出设计、制作与检查时间'};
 if(category==='物料')return {early:-7,late:-1,anchor:'event',reason:'提前 1–7 天备齐、打印或测试物料'};
 if(['news','meeting-minutes'].includes(key))return {early:1,late:3,anchor:'end',reason:'活动结束后 1–3 天整理'};
 if(key==='post')return {early:2,late:7,anchor:'end',reason:'活动结束后 2–7 天完成推送'};
 if(category==='后期')return {early:3,late:14,anchor:'end',reason:'活动结束后 3–14 天归档结项'};
 return {early:-10,late:-2,anchor:'event',reason:'提前 2–10 天处理，可按实际需要拖动调整'};
}
export function recommendedDay(rule:DeadlineRule,anchor:string,redundancy:number){
 return addDays(anchor,Math.round(rule.early+(rule.late-rule.early)*redundancy/100));
}
