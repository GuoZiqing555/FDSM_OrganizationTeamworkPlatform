export function chronologyWarning(events:any[]):string {
  let prior:any;
  for(const event of events){
    const date=event.time_spec?.date?.value;
    if(!date)continue;
    if(prior){
      const before=prior.time_spec.date.value;
      const a=prior.time_spec.time_of_day?.start,b=event.time_spec?.time_of_day?.start;
      if(before>date||(before===date&&a&&b&&a>b))return `「${prior.canonical_name||'未命名节点'}」的时间晚于排在后面的「${event.canonical_name||'未命名节点'}」。确定保留这个顺序吗？`;
    }
    prior=event;
  }
  return '';
}

export function blueEventIds(events:any[],now:number){
  const today=new Date(now+8*3600000).toISOString().slice(0,10);
  const blue=new Set<string>();let previousBlue=false;
  for(const event of events){
    if(event.deleted_at)continue;
    const date=event.time_spec?.date?.value;
    const valid=typeof date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(date)&&Number.isFinite(Date.parse(date))&&new Date(date).toISOString().slice(0,10)===date;
    const active: boolean=valid ? date<=today : previousBlue;
    if(active)blue.add(event.id);previousBlue=active;
  }
  return blue;
}
