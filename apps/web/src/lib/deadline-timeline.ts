export const dayMs=86400000;
export const parseDay=(date:string)=>Date.parse(date+'T00:00:00Z');
export const isoDay=(time:number)=>new Date(time).toISOString().slice(0,10);
export const daysBetween=(from:string,to:string)=>Math.round((parseDay(to)-parseDay(from))/dayMs);
export const dayLabel=(date:string)=>{const [,month,day]=date.split('-');return `${Number(month)}月${Number(day)}日`;};
export const weekdayLabel=(date:string)=>`周${'日一二三四五六'[new Date(parseDay(date)).getUTCDay()]}`;
export const fullDayLabel=(date:string)=>`${dayLabel(date)} ${weekdayLabel(date)}`;
export function relativeDeadline(date:string,today:string,eventDate:string){
 const before=daysBetween(date,eventDate),remaining=daysBetween(today,date);
 return {event:before===0?'活动当天':before>0?`活动前 ${before} 天`:`活动后 ${-before} 天`,
  today:remaining===0?'今天截止':remaining>0?`距今 ${remaining} 天`:`已过 ${-remaining} 天`};
}
export function mondayTicks(today:string,days:number){
 const first=(8-new Date(parseDay(today)).getUTCDay())%7;
 return Array.from({length:Math.max(0,Math.floor((days-first)/7)+1)},(_,i)=>first+i*7);
}
export function weeklyRange(today:string,dates:(string|null|undefined)[]){
 const last=Math.max(28,...dates.filter((date):date is string=>!!date).map(date=>daysBetween(today,date)));
 const end=isoDay(parseDay(today)+last*dayMs);
 // Leave a complete final week and a little room beyond the final dot.
 return last+7-(new Date(parseDay(end)).getUTCDay()||7)+7;
}
export function deadlineUnavailableReason(event:any,now=Date.now()):string{
 const valid=(date:any):date is string=>typeof date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(date)&&Number.isFinite(parseDay(date))&&isoDay(parseDay(date))===date;
 const start=event?.time_spec?.date?.value;
 if(!valid(start))return '活动尚未设置日期，暂时不能管理 DDL';
 const end=valid(event.time_spec?.end_date?.value)?event.time_spec.end_date.value:start,time=event.time_spec?.time_of_day?.end;
 const cutoff=typeof time==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(time)
  ?Date.parse(`${end}T${time}:00+08:00`):Date.parse(`${isoDay(parseDay(end)+dayMs)}T00:00:00+08:00`);
 return ['completed','archived'].includes(event.status)||now>=cutoff?'活动已经结束，不能再管理 DDL':'';
}

export const shanghaiToday=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(new Date());

// Compare calendar days in UTC. Across a non-leap century, Feb 29 can be eight years apart.
export function nearestDeadline(month:string,day:string,anchor?:string|null){
 if(!month&&!day)return null;
 if(!/^\d{1,2}$/.test(month)||!/^\d{1,2}$/.test(day))throw new Error('请填完整的月和日');
 const reference=parseDay(anchor||shanghaiToday());
 const year=new Date(reference).getUTCFullYear();
 let result='',distance=Infinity;
 for(let y=year-8;y<=year+8;y++){
  const date=y+'-'+month.padStart(2,'0')+'-'+day.padStart(2,'0');
  const t=parseDay(date);
  if(!Number.isFinite(t)||isoDay(t)!==date)continue;
  const delta=Math.abs(t-reference);
  if(delta<distance){distance=delta;result=date;}
 }
 if(!result)throw new Error('请检查月份和日期');
 return result;
}
