import {expect,it,vi} from 'vitest';
import {nearestDeadline} from './deadline-timeline';

it('uses the nearest occurrence relative to the task deadline across years',()=>{
 expect(nearestDeadline('1','2','2026-12-31')).toBe('2027-01-02');
 expect(nearestDeadline('12','30','2026-01-01')).toBe('2025-12-30');
 expect(nearestDeadline('2','29','2100-01-01')).toBe('2096-02-29');
 expect(nearestDeadline('2','29','2100-12-31')).toBe('2104-02-29');
});
it('uses Shanghai today for undated tasks, permits clearing, and rejects invalid days',()=>{
 vi.useFakeTimers();
 try{
  vi.setSystemTime(new Date('2026-12-31T23:00:00Z'));
  expect(nearestDeadline('01','02')).toBe('2027-01-02');
  expect(nearestDeadline('','')).toBeNull();
  for(const parts of [['2','30'],['0','1'],['4','31'],['1','']])expect(()=>nearestDeadline(parts[0],parts[1])).toThrow();
 }finally{vi.useRealTimers();}
});
