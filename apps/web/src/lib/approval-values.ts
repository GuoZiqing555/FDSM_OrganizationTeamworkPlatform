import type {DiffRow} from './proposal-groups';
export type BadgeTone='red'|'yellow'|'blue'|'gray';
export type ReadablePart={text:string;badge?:string;tone?:BadgeTone;hint?:string};
const date=(v:any)=>typeof v==='string'?v.replace(/^(\d{4})-(\d{2})-(\d{2})$/,(_,y,m,d)=>`${y}年${Number(m)}月${Number(d)}日`):'';
const certainty=(value:any,exists:boolean):Pick<ReadablePart,'badge'|'tone'>=>value==='not_needed'||value==='none'?{badge:'不设时间',tone:'gray'}:value==='tentative'?{badge:'暂定',tone:'yellow'}:value==='confirmed'&&exists?{badge:'已确定',tone:'blue'}:!exists||value==='unknown'?{badge:'未定',tone:'red'}:{badge:'已确定',tone:'blue'};
const states:Record<string,Pick<ReadablePart,'badge'|'tone'>>={'待办':{badge:'待办',tone:'red'},'正在进行':{badge:'正在进行',tone:'yellow'},'已完成':{badge:'已完成',tone:'blue'},'暂不考虑':{badge:'暂不考虑',tone:'gray'},'已确定':{badge:'已确定',tone:'blue'},'暂定':{badge:'暂定',tone:'yellow'},'未定':{badge:'未定',tone:'red'},'待定':{badge:'未定',tone:'red'},'不设时间':{badge:'不设时间',tone:'gray'}};
export function formatApprovalValue(kind:string,v:any):ReadablePart[]{
 if(!v||typeof v!=='object')return [{text:typeof v==='string'?v:'未设置'}];
 if(kind==='location')return [{text:String(v.value||'地点待定'),...certainty(v.certainty,!!v.value)}];
 if(v.mode==='none'||v.not_needed===true)return [{text:'',badge:'不设时间',tone:'gray'}];
 if(kind==='deadline'){
  const day=v.effective_date||v.date?.value||v.value;
  const rule=v.mode==='event'?'跟随活动日期':v.mode==='previous_workday'?'活动前最后一个工作日':v.mode==='relative'?(Number(v.offset_days)===0?'活动当天':`活动${Number(v.offset_days)<0?'前':'后'} ${Math.abs(Number(v.offset_days)||0)} 天`):'';
  return [{text:day?date(day):rule||'日期待定',...certainty(v.date?.certainty||v.certainty,!!day),hint:[day&&rule?rule:'',v.locked?'固定日期，不随活动调整':''].filter(Boolean).join(' · ')||undefined}];
 }
 const out:ReadablePart[]=[],start=v.date?.value||v.start_date?.value||v.value,end=v.end_date?.value;
 if(start||v.date||v.end_date||v.value){out.push({text:start?`${date(start)}${end&&end!==start?` — ${date(end)}`:''}`:v.original_text||'日期待定',...certainty(v.date?.certainty||v.certainty,!!start)});if(end&&end!==start&&v.end_date?.certainty&&v.end_date.certainty!==(v.date?.certainty||v.certainty))out.push({text:`结束：${date(end)}`,...certainty(v.end_date.certainty,true)});}
 const clock=v.time_of_day||((v.start||v.end)?v:null);
 if(clock&&(clock.start||clock.end||clock.certainty))out.push({text:clock.start?`${clock.start}${clock.end?`–${clock.end}`:''}`:'具体时间待定',...certainty(clock.certainty,!!clock.start)});
 if(!out.length)out.push({text:v.original_text||'时间待定',...certainty(v.certainty,false)});
 return out;
}
export function approvalParts(row:DiffRow,side:'before'|'after'){
 const raw=row[`${side}_value`];
 if(row.value_type&&raw!=null)return formatApprovalValue(row.value_type,raw);
 const text=String(row[side]||'');
 return Object.hasOwn(states,text)?[{text:'',...states[text]}]:[{text}];
}
export function rowSection(row:DiffRow){
 if(row.label.includes(' · '))return row.label.slice(0,row.label.lastIndexOf(' · '));
 if(/时间|日期|地点|学期/.test(row.label))return '安排';
 if(/人员|部门|状态|名称|结束设置|模板/.test(row.label))return '基本信息';
 if(/说明|内容|文字/.test(row.label))return '内容';
 return '资料与关联';
}
