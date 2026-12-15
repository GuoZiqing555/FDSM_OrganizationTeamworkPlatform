import {describe,it,expect} from 'vitest';
import {mondayTicks,weeklyRange,relativeDeadline,fullDayLabel,deadlineUnavailableReason,isoDay,parseDay,dayMs} from '@/lib/deadline-timeline';
describe('weekly DDL calendar and availability',()=>{
 it('marks Mondays seven days apart, including year transitions and Monday today',()=>{
  expect(mondayTicks('2026-10-14',30)).toEqual([5,12,19,26]);
  expect(mondayTicks('2026-10-19',14)).toEqual([0,7,14]);
  const ticks=mondayTicks('2026-12-29',30);
  expect(ticks.map(n=>fullDayLabel(isoDay(parseDay('2026-12-29')+n*dayMs)))).toEqual(['1月4日 周一','1月11日 周一','1月18日 周一','1月25日 周一']);
  expect(weeklyRange('2026-10-14',['2026-11-30'])).toBeGreaterThan(47);
 });
 it('describes past, same-day, pre-event and post-event deadlines without negative labels',()=>{
  expect(relativeDeadline('2026-10-14','2026-10-14','2026-11-01')).toEqual({event:'活动前 18 天',today:'今天截止'});
  expect(relativeDeadline('2026-11-02','2026-10-14','2026-11-01')).toEqual({event:'活动后 1 天',today:'距今 19 天'});
  expect(relativeDeadline('2026-10-13','2026-10-14','2026-11-01').today).toBe('已过 1 天');
 });
 it('blocks missing dates and ended events but keeps ongoing multi-day activities available',()=>{
  const now=Date.parse('2026-10-14T12:00:00+08:00');
  const e=(date:string,end?:string,time?:string,status?:string)=>({status,time_spec:{date:{value:date},end_date:{value:end},time_of_day:{end:time}}});
  expect(deadlineUnavailableReason({},now)).toContain('尚未设置');
  expect(deadlineUnavailableReason(e('2026-02-31'),now)).toContain('尚未设置');
  expect(deadlineUnavailableReason(e('2026-10-13'),now)).toContain('已经结束');
  expect(deadlineUnavailableReason(e('2026-10-14',undefined,'12:00'),now)).toContain('已经结束');
  expect(deadlineUnavailableReason(e('2026-10-14'),now)).toBe('');
  expect(deadlineUnavailableReason(e('2026-10-13','2026-10-15'),now)).toBe('');
  expect(deadlineUnavailableReason(e('2026-10-15',undefined,undefined,'completed'),now)).toContain('已经结束');
  expect(deadlineUnavailableReason(e('2026-10-14'),Date.parse('2026-10-14T16:00:00Z'))).toContain('已经结束');
 });
});
