import {describe,expect,it} from 'vitest';
import {deadlineRule,recommendedDay,manualDeadline,sameDeadlineRule,dateOnly} from './deadline-policy';
const task=(key:string,title='已重命名')=>({title,workspace:{template_key:key}});
describe('deadline recommendation policy',()=>{
 it('bases planning on the first offline activity and keeps print deadlines before the event',()=>{
  const plan=deadlineRule(task('plan'))!;expect(plan.anchor).toBe('first_offline');
  expect(recommendedDay(plan,'2026-11-30',100)).toBe('2026-11-16');expect(recommendedDay(plan,'2026-11-30',0)).toBe('2026-11-02');
  expect(recommendedDay(deadlineRule(task('namecards'))!,'2026-11-30',100)).toBe('2026-11-29');
 });
 it('excludes photos and handles renamed and custom tasks by their template category',()=>{
  expect(deadlineRule(task('upload'))).toBeNull();
  expect(deadlineRule(task('blank-3'))?.late).toBe(-1);
  expect(deadlineRule(task('blank-4'))?.late).toBe(-3);
  expect(deadlineRule(task('post'))?.anchor).toBe('end');
  expect(deadlineRule(task('security'))?.workday).toBe(true);
 });
 it('protects current and legacy manual values, including manually cleared dates',()=>{
  expect(manualDeadline({mode:'absolute'})).toBe(true);expect(manualDeadline({mode:'relative'})).toBe(true);
  expect(manualDeadline({mode:'event',manual:true})).toBe(true);
  expect(manualDeadline({mode:'absolute',source:'recommendation',manual:false})).toBe(false);
  expect(manualDeadline({mode:'event'})).toBe(false);
 });
 it('ignores derived changes and rejects invalid dates',()=>{
  expect(sameDeadlineRule({mode:'event',effective_date:'2026-10-10'},{mode:'event',effective_date:'2026-10-11'})).toBe(true);
  expect(sameDeadlineRule({mode:'event'},{mode:'relative',offset_days:-7})).toBe(false);
  expect(dateOnly('2026-02-31')).toBeNull();expect(dateOnly('2026-11-30')).toBe('2026-11-30');
 });
});
