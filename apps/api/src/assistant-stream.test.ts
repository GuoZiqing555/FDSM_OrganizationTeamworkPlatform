import {describe,it,expect} from 'vitest';
import {publicUpdatePrefix,consumePlannerStream} from './assistant-stream';
describe('public planner updates',()=>{
 it('waits for a complete escaped string and never emits internal JSON/reasoning',()=>{
  expect(publicUpdatePrefix('{"public_update":"先查看')).toBeNull();
  expect(publicUpdatePrefix('{"public_update":"我会先核对\\n\\"通知\\"。",')).toBe('我会先核对\n"通知"。');
  expect(publicUpdatePrefix('{"reason":"内部分析","public_update":"说明"}')).toBeNull();
 });
 it('publishes explanation before the complete plan and only once',async()=>{
  const updates:string[]=[];async function* events(){yield {type:'response.reasoning_text.delta',delta:'hidden'};yield {type:'response.output_text.delta',delta:'{"public_update":"已有开营仪式，我会补充其下的任务。",'};expect(updates).toEqual(['已有开营仪式，我会补充其下的任务。']);yield {type:'response.output_text.delta',delta:'"mode":"changes"}'};yield {type:'response.completed',response:{output:[{type:'message',content:[{type:'output_text',text:'complete-plan'}]}],usage:{total_tokens:20}}};}
  const r=await consumePlannerStream(events(),async text=>{updates.push(text);});expect(updates).toHaveLength(1);expect(r.output_text).toBe('complete-plan');expect(r.usage.total_tokens).toBe(20);
 });
 it('never treats an interrupted stream as a usable plan',async()=>{
  async function* events(){yield {type:'response.output_text.delta',delta:'{"public_update":"准备核对。",'};}
  await expect(consumePlannerStream(events(),async()=>{})).rejects.toThrow(/中断/);
 });
 it('reports transport activity before a public explanation is available without exposing raw content',async()=>{
  const updates:string[]=[],activity:number[]=[];
  async function* events(){
   yield {type:'response.created'};
   yield {type:'response.reasoning_text.delta',delta:'private reasoning'};
   yield {type:'response.output_text.delta',delta:'{"public_update":"正在核对'};
   expect(activity).toHaveLength(3);expect(updates).toEqual([]);
   yield {type:'response.output_text.delta',delta:'现有时间。",'};
   yield {type:'response.completed',response:{output_text:'done'}};
  }
  await consumePlannerStream(events(),async text=>{updates.push(text);},async()=>{activity.push(1);});
  expect(updates).toEqual(['正在核对现有时间。']);expect(activity).toHaveLength(5);
 });
 it('does not execute incomplete or failed responses',async()=>{
  async function* events(){yield {type:'response.incomplete'};}
  await expect(consumePlannerStream(events(),async()=>{})).rejects.toMatchObject({code:'max_output_tokens'});
 });
});
