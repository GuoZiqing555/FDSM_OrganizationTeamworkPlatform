import type {WorkspaceMode} from './feature-settings';
import {addDays,dateOnly} from './deadline-policy';

export function eventTimeForMode(spec:any,mode:WorkspaceMode){
 if(mode!=='two_level'||!spec?.end_date)return spec;
 const {end_date,...time}=spec;
 return time;
}

export function eventForMode<T extends {time_spec:any}>(event:T,mode:WorkspaceMode):T{
 return mode==='two_level'?{...event,time_spec:eventTimeForMode(event.time_spec,mode)}:event;
}

// A single-date edit moves a previously saved range as a whole for three-level mode.
export function storedEventTime(spec:any,mode:WorkspaceMode,previous?:any){
 const time=eventTimeForMode(spec,mode);
 if(mode!=='two_level'||!previous?.end_date)return time;
 const from=dateOnly(previous.date?.value),to=dateOnly(time.date?.value),end=dateOnly(previous.end_date.value);
 if(!from||!to||!end)return time;
 const duration=(Date.parse(end)-Date.parse(from))/86400000;
 return {...time,end_date:{...previous.end_date,value:addDays(to,duration)}};
}
