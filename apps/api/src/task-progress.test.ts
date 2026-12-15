import {describe,it,expect} from 'vitest';
import {applyTaskProgress,bindSingleComponent} from './task-progress';
const c=(state='todo',text='')=>({id:'text',type:'text',state,text});
describe('one-shot task progress',()=>{
 it('a sole component always inherits the main state, including manual red and gray',()=>{
   const before={state:'done',components:[c('in_progress','kept')]};
   for(const state of ['todo','not_needed','in_progress','done']){
     const next=applyTaskProgress(before,{state,components:[c('in_progress','kept')]});
     expect(next.state).toBe(state);expect(next.components[0].state).toBe(state);
   }
   expect(applyTaskProgress({state:'todo',components:[c()]},{state:'todo',components:[c('done')]}).state).toBe('todo');
 });
 it('text changes move red and gray to yellow, preserving blue',()=>{
   for(const state of ['todo','not_needed','done']){
     const before={state,components:[c(state)]};
     const next=applyTaskProgress(before,{...before,components:[c(state,'content')]});
     expect(next.state).toBe(state==='done'?'done':'in_progress');
     expect(next.components[0].state).toBe(state==='done'?'done':'in_progress');
   }
 });
 it('a file upload is progress, not completion',()=>{
   const before={state:'todo',components:[{id:'f',type:'upload',state:'todo'}]};
   expect(applyTaskProgress(before,before,{uploadComponentId:'f'})).toMatchObject({state:'in_progress',components:[{state:'in_progress'}]});
 });
 it('all state-bearing children complete triggers completion once',()=>{
   const before={state:'todo',components:[c(),{id:'r',type:'review',state:'todo'},{id:'d',type:'download',state:'todo'}]};
   const done=applyTaskProgress(before,{...before,components:before.components.map(x=>x.id==='text'?{...x,state:'done'}:x)});
   expect(done.state).toBe('done');
   const manual=applyTaskProgress(done,{...done,state:'todo'});expect(manual.state).toBe('todo');
   expect(applyTaskProgress(manual,manual).state).toBe('todo');
 });
 it('manual child and parent state overrides win in the same edit',()=>{
   const before={state:'in_progress',components:[c('in_progress','old')]};
   const next=applyTaskProgress(before,{state:'todo',components:[c('todo','new')]});
   expect(next.state).toBe('todo');expect(next.components[0].state).toBe('todo');
 });
 it('component metadata changes start the parent but do not reset blue',()=>{
   for(const state of ['todo','not_needed','done']){
     const before={state,components:[c()]};
     expect(applyTaskProgress(before,{...before,components:[{...c(),label:'renamed'}]}).state).toBe(state==='done'?'done':'in_progress');
   }
 });
 it('moves legacy single-child assignees to the task and clears the hidden child',()=>{
   const value=bindSingleComponent({state:'todo',assignee_ids:['a'],components:[{id:'x',type:'text',state:'todo',assignee_ids:['a','b']}]});
   expect(value.assignee_ids).toEqual(['a','b']);expect(value.components[0].assignee_ids).toEqual([]);
 });
});
