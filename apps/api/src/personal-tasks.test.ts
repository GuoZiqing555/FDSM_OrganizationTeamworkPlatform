import {describe,it,expect} from 'vitest';
import {assignedTo,needsHandling,needsReview} from './personal-tasks';
import {calendarWeek} from '../../web/src/lib/calendar-layout';
describe('personal inbox',()=>{
 it('ignores department/project association and unassigned work',()=>{expect(needsHandling({workspace:{state:'todo'},is_related:true},'me')).toBe(false);expect(assignedTo({},'')).toBe(false);});
 it('includes explicitly assigned open main tasks',()=>{expect(needsHandling({assignee_account_id:'me',workspace:{state:'todo'}},'me')).toBe(true);expect(needsHandling({workspace:{assignee_ids:['me'],state:'done'}},'me')).toBe(false);});
 it('uses own component status even if main state was manually completed',()=>{const t={workspace:{state:'done',components:[{type:'text',state:'todo',assignee_ids:['me']}]}};expect(needsHandling(t,'me')).toBe(true);t.workspace.components[0].state='done';expect(needsHandling(t,'me')).toBe(false);});
 it('separates active review from processing without treating review assignment as processing',()=>{const t={pending_review:true,workspace:{state:'todo',assignee_ids:['me']}};expect(needsReview(t,'me')).toBe(true);expect(needsHandling(t,'me')).toBe(false);expect(needsHandling({workspace:{components:[{type:'review',state:'todo',assignee_ids:['me']}]}},'me')).toBe(false);});
});
describe('three-item calendar',()=>{
 const start=Date.parse('2026-09-21T00:00:00Z');
 it('prioritizes events, then own tasks, and exposes all overflow',()=>{const items=[{id:'other',type:'task'},{id:'own',type:'task',is_mine:true},{id:'event2',type:'event'},{id:'event1',type:'event'}].map(i=>({...i,date:'2026-09-21'}));const result=calendarWeek(items,start);expect(result.bars.map(i=>i.id)).toEqual(['event1','event2','own']);expect(result.days[0]).toHaveLength(4);});
 it('preserves partial-day range geometry and merges adjacent days',()=>{const r=calendarWeek([{id:'range',type:'event',date:'2026-09-24',start_time:'12:00',end_date:'2026-09-26',end_time:'23:00'}],start);expect(r.bars).toHaveLength(1);expect(r.bars[0].left).toBe(50);expect(r.days.map(d=>d.length)).toEqual([0,0,0,1,1,1,0]);});
 it('limits every day, including interrupted multi-day bars and week boundaries',()=>{const list=Array.from({length:5},(_,i)=>({id:String(i),type:'event',date:'2026-09-20',end_date:'2026-09-23'}));list.push({id:'later',type:'event',date:'2026-09-24',end_date:'2026-09-24'});const r=calendarWeek(list,start);for(let d=0;d<7;d++)expect(r.bars.filter(i=>i.a<start+(d+1)*86400000&&i.b>start+d*86400000).length).toBeLessThanOrEqual(3);expect(r.bars.some(i=>i.id==='later')).toBe(true);});
});
