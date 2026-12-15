const day=86400000;

/** Normalize and order a calendar snapshot once, independently of the visible month. */
export function prepareCalendar(items:any[]){
 const priority=(i:any)=>i.type==='event'?0:i.is_mine?1:2;
 const ordered=items.map(i=>{
  const a=Date.parse(`${i.date}T${i.type==='task'?'00:00':i.start_time||'00:00'}:00Z`);
  const end=i.type==='task'?a+day:i.end_time?Date.parse(`${i.end_date||i.date}T${i.end_time}:00Z`):Date.parse(`${i.end_date||i.date}T00:00:00Z`)+day;
  return {...i,a,b:Math.max(end,a+day/48)};
 }).filter(i=>Number.isFinite(i.a)&&Number.isFinite(i.b)).sort((a,b)=>priority(a)-priority(b)||a.a-b.a||b.b-a.b||String(a.id).localeCompare(String(b.id)));
 return {ordered};
}

export function calendarWeek(source:any[]|ReturnType<typeof prepareCalendar>,start:number){
 const {ordered}=Array.isArray(source)?prepareCalendar(source):source;
 const sorted=ordered.filter(i=>i.a<start+7*day&&i.b>start);
 const days=Array.from({length:7},(_,d)=>sorted.filter(i=>i.a<start+(d+1)*day&&i.b>start+d*day));
 // Per-day top three; merge adjacent cells on the same lane into continuous bars.
 const bars:any[]=[];
 for(let d=0;d<7;d++)for(let lane=0;lane<Math.min(3,days[d].length);lane++){
  const item=days[d][lane],a=Math.max(item.a,start+d*day),b=Math.min(item.b,start+(d+1)*day);
  const prior=bars.find(r=>r.id===item.id&&r.type===item.type&&r.lane===lane&&r.b===a);
  if(prior)prior.b=b;else bars.push({...item,a,b,lane});
 }
 return {days,bars:bars.map(i=>({...i,left:(i.a-start)/(7*day)*100,width:(i.b-i.a)/(7*day)*100}))};
}
