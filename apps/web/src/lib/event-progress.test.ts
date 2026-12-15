import {expect,it} from 'vitest';
import {progressTaskValue} from './event-overview';

it('uses live event fields for progress rows regardless of task title',()=>{
 const event={time_spec:{date:{value:'2026-12-30'},end_date:{value:'2027-01-01',certainty:'tentative'},time_of_day:{start:'13:30',end:'15:00'}},location_spec:{value:'礼堂',certainty:'tentative'}};
 const value=(template_key:string,data:object=event)=>progressTaskValue({title:'自定义',workspace:{template_key}} as Parameters<typeof progressTaskValue>[0],data);
 expect(value('date')).toBe('2026/12/30 — 2027/01/01（暂定）');
 expect(value('time')).toBe('13:30 — 15:00');
 expect(value('venue')).toBe('礼堂（暂定）');
 expect(value('date',{})).toBe('待定');
 expect(value('note')).toBeNull();
});
