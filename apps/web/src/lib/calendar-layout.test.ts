import {expect,it,vi} from 'vitest';
import {calendarWeek,prepareCalendar} from './calendar-layout';

it('reuses prepared ranges without mutating or reparsing a cross-month event',()=>{
 const start=Date.parse('2026-09-28T00:00:00Z');
 const next=start+7*86400000;
 const items=[{id:'1',type:'event',date:'2026-09-30',end_date:'2026-10-06'},
  {id:'2',type:'task',date:'2026-10-05',is_mine:true}];
 const prepared=prepareCalendar(items);
 const parse=vi.spyOn(Date,'parse');
 try{
  const first=calendarWeek(prepared,start);
  const second=calendarWeek(prepared,next);
  expect(first.bars.map(b=>b.id)).toEqual(['1']);
  expect(second.bars.map(b=>b.id)).toEqual(['1','2']);
  expect(calendarWeek(prepared,start)).toEqual(first);
  expect(parse).not.toHaveBeenCalled();
 }finally{parse.mockRestore();}
});
