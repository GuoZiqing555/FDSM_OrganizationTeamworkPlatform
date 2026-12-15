import {describe,it,expect} from 'vitest';
import {reviseOperations,operationPayload,fingerprint} from './assistant-contract';
import {compactDetail} from './assistant-reader';

const op=(stable_id:string,kind:string,payload:any)=>({stable_id,kind,payload_json:JSON.stringify(payload),evidence:'用户要求'});
describe('assistant revision contracts',()=>{
 it('changes only explicitly replaced items and preserves their stable identity',()=>{
  const original=[op('project','project.create',{name:'第一期'}),op('event','event.create',{project_ref:1,canonical_name:'开营'})];
  const changed=reviseOperations(original,[{item_id:'project',action:'replace',operation:op('ignored','project.create',{name:'第二期'})}]);
  expect(changed[0].stable_id).toBe('project');expect(operationPayload(changed[0]).name).toBe('第二期');expect(changed[1]).toEqual(original[1]);expect(operationPayload(original[0]).name).toBe('第一期');
 });
 it('cannot silently redirect a dependency to a different object after removal',()=>{
  const original=[op('project','project.create',{name:'A'}),op('event','event.create',{project_ref:1,canonical_name:'B'})];
  expect(()=>reviseOperations(original,[{item_id:'project',action:'remove'}])).toThrow(/依赖/);
 });
 it('renumbers remaining symbolic references after unrelated items are removed',()=>{
  const result=reviseOperations([op('unrelated','project.create',{name:'X'}),op('project','project.create',{name:'A'}),op('event','event.create',{project_ref:2,canonical_name:'B'})],[{item_id:'unrelated',action:'remove'}]);
  expect(operationPayload(result[1]).project_ref).toBe(1);
 });
 it('compares semantic JSON independently of property ordering',()=>{
  expect(fingerprint({patch:{title:'A',notes:'B'},id:'x'})).toBe(fingerprint({id:'x',patch:{notes:'B',title:'A'}}));
 });
 it('includes root-level project tasks and their custom component semantics',()=>{
  const detail=compactDetail('project',{id:'p',events:[{id:'e',canonical_name:'活动'}],tasks:[{id:'t',event_id:'e',title:'自定义名称',template_key:'leaders',workspace:{category:'人员',components:[{id:'text',type:'text',label:'出席名单',text:'张同学'}]}}]});
  expect(detail.events[0].task_count).toBe(1);expect(detail.tasks[0].template_key).toBe('leaders');expect(detail.tasks[0].workspace.components[0].text).toBe('张同学');expect(detail.truncated).toBe(false);
 });
 it('marks large project summaries as incomplete',()=>{
  const detail=compactDetail('project',{tasks:Array.from({length:105},(_,i)=>({id:String(i)}))});expect(detail.task_count).toBe(105);expect(detail.tasks).toHaveLength(100);expect(detail.truncated).toBe(true);
 });
});
