'use client';
import {useEffect,useState} from 'react';
import {api} from './api';
import {dayMs,isoDay,parseDay} from './deadline-timeline';

export type ActivityCard = {
 id:string;project_id:string;name:string;project_name:string;event_type:string;
 time_spec:{date?:{value?:string;certainty?:string};time_of_day?:{start?:string;end?:string;certainty?:string}};
 semester_year:number;semester_season:'spring'|'autumn';owner_org_unit:string|null;related_departments:string[];
 is_related:boolean;is_ended:boolean;ended_automatically:boolean;
};

export const activityTitle=(projectName:string|undefined,eventName:string|undefined)=>
 projectName&&projectName===eventName?projectName:[projectName,eventName||'名称待定'].filter(Boolean).join(' ');

export function activityHasPassed(activity:Pick<ActivityCard,'time_spec'>,now:number) {
 const {date,time_of_day}=activity.time_spec||{};
 const day=date?.value;
 if(!day||['tentative','unknown'].includes(date?.certainty||''))return false;
 const dayStart=parseDay(day);
 if(!Number.isFinite(dayStart)||isoDay(dayStart)!==day)return false;
 const clock=time_of_day?.end||time_of_day?.start;
 if(clock&&['tentative','unknown'].includes(time_of_day?.certainty||''))return false;
 const cutoff=clock?Date.parse(`${day}T${clock}:00+08:00`):Date.parse(`${isoDay(dayStart+dayMs)}T00:00:00+08:00`);
 return now>=cutoff;
}

export function useWorkspaceActivities(enabled:boolean){
 const [data,setData]=useState<{activities:ActivityCard[];standalone_projects:any[]}>();
 const [error,setError]=useState('');
 useEffect(()=>{
  if(!enabled){setData(undefined);setError('');return;}
  let request:AbortController|undefined;
  async function load(){
   request?.abort();const controller=new AbortController();request=controller;
   try{
    const next=await api<NonNullable<typeof data>>('workspace/activities',{signal:controller.signal});
    if(!controller.signal.aborted){setData(next);setError('');}
   }catch(e){if(!controller.signal.aborted)setError(e instanceof Error?e.message:'活动加载失败');}
  }
  void load();
  window.addEventListener('focus',load);
  return()=>{request?.abort();window.removeEventListener('focus',load);};
 },[enabled]);
 return {data,error};
}
