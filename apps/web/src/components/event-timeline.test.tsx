import {describe,expect,it} from 'vitest';
import {blueEventIds} from '@/lib/event-timeline';
const now=Date.parse('2026-10-14T09:00:00+08:00');
const event=(id:string,date?:string)=>({id,time_spec:date?{date:{value:date}}:{}});
describe('undated event timeline colour',()=>{
 it('inherits the immediate visible predecessor across chains, with an initial gray node',()=>{
  const events=[event('first'),event('past','2026-10-01'),event('u1'),event('u2'),event('future','2026-10-20'),event('u3')];
  expect([...blueEventIds(events,now)]).toEqual(['past','u1','u2']);
 });
 it('recomputes after reordering and ignores deleted predecessors',()=>{
  const past=event('past','2026-10-01'),future=event('future','2026-10-20'),undated=event('u');
  expect(blueEventIds([past,undated,future],now).has('u')).toBe(true);
  expect(blueEventIds([past,future,undated],now).has('u')).toBe(false);
  expect(blueEventIds([past,{...future,deleted_at:'deleted'},undated],now).has('u')).toBe(true);
  expect(blueEventIds([undated,past,future],now).has('u')).toBe(false);
 });
 it('handles today, invalid dates, empty timelines and China day boundaries',()=>{
  expect([...blueEventIds([event('today','2026-10-14'),event('bad','bad'),event('invalid','2026-02-31')],now)]).toEqual(['today','bad','invalid']);
  expect(blueEventIds([],now).size).toBe(0);
  expect(blueEventIds([event('today','2026-10-14')],Date.parse('2026-10-13T16:01:00Z')).size).toBe(1);
 });
});
