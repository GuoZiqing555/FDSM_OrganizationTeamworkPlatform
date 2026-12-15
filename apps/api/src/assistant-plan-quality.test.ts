import {describe,it,expect} from 'vitest';
import {normalizeEventFields,validatePlanQuality,planningReference} from './assistant-plan-quality';
const event=(payload:any,evidence='')=>({kind:'event.create',payload_json:JSON.stringify({canonical_name:'考试',...payload}),evidence});
const task=(title:string,template_key='blank-3')=>({kind:'task.create',payload_json:JSON.stringify({title,template_key})});
describe('assistant plan facts and template reuse',()=>{
 it('provides actual templates and formats before the first model call',()=>{expect(planningReference.template_catalog.find(t=>t.name==='试卷')?.key).toBe('material-exam');expect(planningReference.event_fields.time_spec.time_of_day.start).toContain('HH:mm');});
 it('rejects flat dates, misplaced clocks and contradictory unknown values',()=>{
  for(const time_spec of [{date:'2026-11-12'},{start_time:'14:00'},{date:{value:'2026-11-12',certainty:'unknown'}}])expect(()=>normalizeEventFields({time_spec})).toThrow(/活动信息校验/);
  expect(()=>normalizeEventFields({location_spec:{name:'教室'}})).toThrow();
 });
 it('retains precise dates and tentative location independently',()=>{
  const p={time_spec:{date:{value:'2026-11-12'},time_of_day:{start:'14:00',end:'16:00'}},location_spec:{value:'A101',certainty:'tentative'}};
  normalizeEventFields(p);expect((p.time_spec.date as any).certainty).toBe('confirmed');expect(p.location_spec.certainty).toBe('tentative');
 });
 it('returns missing explicit date, clock and location to the planner for correction',()=>{
  expect(()=>validatePlanQuality([event({},'考试11月12日14:00开始，地点：A101')],'')).toThrow(/日期、具体时刻、地点/);
  expect(()=>validatePlanQuality([event({time_spec:{date:{value:'2026-11-12'},time_of_day:{start:'14:00'}},location_spec:{value:'A101'}},'考试11月12日14:00开始，地点：A101')],'')).not.toThrow();
 });
 it('allows vague dates, time-free milestones and task deadlines',()=>{
  for(const text of ['考试11月中旬，地点待定','准备节点不设时间','试卷截止11月12日14:00，考试另定'])expect(()=>validatePlanQuality([event({},text)],text)).not.toThrow();
 });
 it('prefers exam template and puts extra instructions in components',()=>{
  expect(()=>validatePlanQuality([task('试卷命题与考试内容准备')],'安排考试试卷')).toThrow(/material-exam/);
  expect(()=>validatePlanQuality([task('试卷','material-exam')],'安排考试试卷')).not.toThrow();
  expect(()=>validatePlanQuality([task('试卷命题与考试内容准备')],'新建一个名为“试卷命题与考试内容准备”的任务')).not.toThrow();
 });
 it('does not invent templates for custom work or guess between several resources',()=>{
  for(const name of ['校友接送安排','试卷和答辩'])expect(()=>validatePlanQuality([task(name)],'补全工作')).not.toThrow();
 });
});
