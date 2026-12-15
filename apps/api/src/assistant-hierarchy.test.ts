import {describe,it,expect} from 'vitest';
import {validateAssistantHierarchy,hierarchyRules} from './assistant-hierarchy';
const event=(title:string)=>({kind:'event.create',payload:{project_id:'p',canonical_name:title}});
const task=(title:string,event_id='e')=>({kind:'task.create',payload:{project_id:'p',event_id,title,template_key:'file'}});
const inspected=new Map<string,any>([['project:p',{name:'新骨营',events:[{id:'e',canonical_name:'开营仪式'}],tasks:[{id:'t',event_id:'e',title:'嘉宾接送安排'}]}]]);
describe('assistant event/task semantics',()=>{
 it('rejects preparation items incorrectly promoted into separate events',()=>{
  for(const title of ['海报','制作海报','主持人','签到表','准备签到表','新骨营开营仪式海报','制作海报节点'])expect(()=>validateAssistantHierarchy([event(title)],inspected,'开营仪式要准备海报、主持人和签到表')).toThrow(/层级校验/);
  expect(()=>validateAssistantHierarchy([{kind:'project.create',payload:{name:'新骨营'}},{kind:'event.create',payload:{project_ref:1,canonical_name:'新骨营海报'}}],new Map(),'安排海报任务')).toThrow(/层级校验/);
 });
 it('also recognizes existing custom task names',()=>{
  expect(()=>validateAssistantHierarchy([event('嘉宾接送安排')],inspected,'更新嘉宾接送安排')).toThrow(/已有任务/);
 });
 it('accepts independent activities and milestones without requiring time',()=>{
  for(const title of ['开营仪式','前期准备','主持人培训','海报设计比赛','答辩','结项'])expect(()=>validateAssistantHierarchy([event(title)],inspected,'安排相关活动')).not.toThrow();
 });
 it('respects explicit custom nodes and rejects negative instructions as consent',()=>{
  for(const instruction of ['新建一个叫海报的活动','创建活动海报','把海报作为独立节点'])expect(()=>validateAssistantHierarchy([event('海报')],inspected,instruction)).not.toThrow();
  expect(()=>validateAssistantHierarchy([event('海报')],inspected,'不要把海报作为独立节点')).toThrow(/层级校验/);
  expect(()=>validateAssistantHierarchy([event('海报')],inspected,'把海报作为独立节点\n海报改为任务')).toThrow(/层级校验/);
 });
 it('accepts an explicit independent-node choice but keeps other items protected',()=>{
  expect(()=>validateAssistantHierarchy([event('海报')],inspected,'作为独立活动','海报应作为任务还是独立活动？')).not.toThrow();
  expect(()=>validateAssistantHierarchy([event('签到表')],inspected,'作为独立活动','海报应作为任务还是独立活动？')).toThrow();
 });
 it('requires new tasks to belong to an event, including symbolic references',()=>{
  expect(()=>validateAssistantHierarchy([task('照片','')],inspected,'补全照片任务')).toThrow(/归入一个 event/);
  expect(()=>validateAssistantHierarchy([task('海报'),task('主持人'),task('签到表')],inspected,'补全开营仪式')).not.toThrow();
  expect(()=>validateAssistantHierarchy([{kind:'task.create',payload:{project_ref:1,event_ref:2,title:'海报',template_key:'poster'}}],inspected,'新建开营仪式')).not.toThrow();
 });
 it('defines distinctions and reuse rules without additional model calls',()=>{
  expect(hierarchyRules).toContain('task 下才是');expect(hierarchyRules).toContain('同一个 event_ref');expect(hierarchyRules).toContain('普通节点可无时间');
 });
});
