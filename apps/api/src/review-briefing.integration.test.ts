import {beforeAll,afterAll,it,expect,vi} from 'vitest';
import {PGlite} from '@electric-sql/pglite';
import {randomUUID} from 'node:crypto';
import * as schemas from './schema';
const store=vi.hoisted(()=>({client:null as any}));
vi.mock('./db',()=>({db:{query:(sql:string,args?:any[])=>store.client.query(sql,args),transaction:(fn:any)=>store.client.transaction(fn)},many:async(sql:string,args:any[]=[],tx:any=store.client)=>(await tx.query(sql,args)).rows,one:async(sql:string,args:any[]=[],tx:any=store.client)=>(await tx.query(sql,args)).rows[0]??null,inTransaction:(tx:any,fn:any)=>tx?fn(tx):store.client.transaction(fn)}));
import {createProject,createEvent,createTask,updateTask} from './work';
import {submitTaskReview,actOnTaskReview,withdrawTaskReview,taskReviews,reviewBoard} from './task-review';
import {assistantResources} from './assistant-reader';
import {secretaryDigest} from './assistant-briefing';
const query=async(sql:string,args:any[]=[])=> (await store.client.query(sql,args)).rows;
let sender:any,teacher:any,other:any;
beforeAll(async()=>{
 store.client=new PGlite();
 await store.client.exec(schemas.schema);
 async function account(role:string,identity:string){const id=randomUUID();await query('INSERT INTO accounts(id,username,password_hash,role,identity,display_name) VALUES($1,$2,\'x\',$3,$4,$4)',[id,id,role,identity]);return {id,username:id,role,identity,display_name:identity,org_unit:null};}
 sender=await account('staff','干事');teacher=await account('teacher','指导老师');other=await account('staff','干事');
},30000);
afterAll(async()=>{await store.client?.close();});
async function fixture(state='not_needed'){
 const admin={...sender,role:'admin'},project=await createProject(admin,{name:'审核测试'+randomUUID().slice(0,6)});
 const event=await createEvent(sender,{project_id:project.id,canonical_name:'开营仪式',time_spec:{date:{value:'2026-11-01',certainty:'confirmed'}}});
 const task=await createTask(sender,{project_id:project.id,event_id:event.id,title:'通知',template_key:'note'});
 await updateTask(sender,task.id,{expected_version:1,workspace:{state,assignee_ids:[teacher.id],components:[{id:'review',type:'review',label:'指导老师送审',text:'',state,assignee_ids:[],asset_ids:[]}]}});
 return {project,event,task};
}
const current=async(id:string)=>(await query('SELECT * FROM tasks WHERE id=$1',[id]))[0];
const notices=async(id:string)=>query("SELECT n.* FROM notifications n JOIN outbox_events o ON o.id=n.source_event_id WHERE o.payload->>'round_id'=$1",[id]);
it('undo removes history, board and notices, restores the original grey state and preserves other rounds',async()=>{
 const {task}=await fixture(),{task:second}=await fixture();
 const round=await submitTaskReview(sender,task.id,{component_id:'review'}),untouched=await submitTaskReview(sender,second.id,{component_id:'review'});
 expect(await notices(round.round_id)).toHaveLength(1);
 expect((await reviewBoard(other)).items.find(r=>r.round_id===round.round_id)?.can_process).toBe(false);
 expect((await reviewBoard(sender)).items.find(r=>r.round_id===round.round_id)).toMatchObject({can_process:true,component_label:'指导老师送审'});
 await expect(withdrawTaskReview(other,task.id,round.round_id)).rejects.toThrow('只有送审人');
 await expect(withdrawTaskReview({...other,role:'admin'},task.id,round.round_id)).rejects.toThrow('只有送审人');
 await withdrawTaskReview(sender,task.id,round.round_id);
 expect(await taskReviews(sender,task.id)).toHaveLength(0);
 expect((await current(task.id)).workspace.state).toBe('not_needed');
 expect(await notices(round.round_id)).toHaveLength(0);
 expect(await notices(untouched.round_id)).toHaveLength(1);
 expect((await reviewBoard(sender)).items.some(r=>r.round_id===round.round_id)).toBe(false);
 await expect(actOnTaskReview(teacher,task.id,round.round_id,{action:'approved'})).rejects.toThrow('不存在');
});
it('withdrawal keeps later manual edits and removes pending notices for all reviewers',async()=>{
 const {task}=await fixture('todo'),r=await submitTaskReview(sender,task.id,{component_id:'review',recipient_ids:[teacher.id,other.id]});
 expect(await notices(r.round_id)).toHaveLength(2);
 let t=await current(task.id);await updateTask(sender,task.id,{expected_version:t.version,workspace:{state:'done'}});
 await withdrawTaskReview(sender,task.id,r.round_id);
 expect((await current(task.id)).workspace.state).toBe('done');expect(await notices(r.round_id)).toHaveLength(0);
});
it('completed opinion rounds remain in history when a subsequent submission is withdrawn',async()=>{
 const {task}=await fixture('todo'),r=await submitTaskReview(sender,task.id,{component_id:'review',recipient_ids:[teacher.id,other.id]});
 await expect(actOnTaskReview(teacher,task.id,r.round_id,{action:'approved'})).rejects.toThrow('个人意见');
 await expect(actOnTaskReview(teacher,task.id,r.round_id,{action:'commented',comment:' '})).rejects.toThrow('个人意见');
 expect(await actOnTaskReview(teacher,task.id,r.round_id,{action:'commented',comment:'请补充时间'})).toEqual({status:'pending'});
 expect((await notices(r.round_id)).some(n=>n.recipient_id===teacher.id)).toBe(false);
 await expect(actOnTaskReview(teacher,task.id,r.round_id,{action:'commented',comment:'再次提交'})).rejects.toThrow('不在本轮');
 expect(await actOnTaskReview(other,task.id,r.round_id,{action:'commented',comment:'建议保留现场说明'})).toEqual({status:'completed'});
 expect((await current(task.id)).workspace.state).toBe('in_progress');
 expect((await reviewBoard(sender,{status:'completed'})).items.find(r=>r.round_id===r.round_id)?.status).toBe('completed');
 const r2=await submitTaskReview(sender,task.id,{component_id:'review'});
 await withdrawTaskReview(sender,task.id,r2.round_id);
 const history=await taskReviews(sender,task.id);
 expect(history).toHaveLength(1);expect(history[0].status).toBe('completed');
 expect(history[0].history.map((h:any)=>h.comment)).toEqual(['','请补充时间','建议保留现场说明']);
});
it('board follows renamed tasks, hides deleted events and secret tasks, and pages results',async()=>{
 const {task,event}=await fixture();await submitTaskReview(sender,task.id,{component_id:'review'});
 const t=await current(task.id);await updateTask(sender,task.id,{expected_version:t.version,title:'新通知'});
 expect((await reviewBoard(sender)).items.find(r=>r.task_id===task.id)?.task_title).toBe('新通知');
 await query('UPDATE tasks SET workspace=workspace||$2::jsonb WHERE id=$1',[task.id,JSON.stringify({allowed_tags:['保密测试']})]);
 expect((await reviewBoard(other)).items.some(r=>r.task_id===task.id)).toBe(false);
 await query('UPDATE tasks SET workspace=workspace-$2 WHERE id=$1',[task.id,'allowed_tags']);
 await query('UPDATE events SET deleted_at=now() WHERE id=$1',[event.id]);
 expect((await reviewBoard(sender)).items.some(r=>r.task_id===task.id)).toBe(false);
 expect((await reviewBoard(sender,{page:999})).items.length).toBeLessThanOrEqual(25);
});
it('briefing returns a real hierarchy, review facts and bounded history, without exposing secret tasks',async()=>{
 const {project,task}=await fixture('todo');await submitTaskReview(sender,task.id,{component_id:'review'});
 const resources=assistantResources(sender,async()=>{});
 const report:any=await resources.search({type:'overview',project_id:project.id});
 expect(report.items[0].project).toBe(project.name);expect(report.items[0].tasks[0].pending_reviews[0].reviewers[0].name).toBe('指导老师');
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai'}).format(new Date());
 const log:any=await resources.search({type:'activity',project_id:project.id,start:today,end:today});
 expect(log.items.some((r:any)=>r.action==='task_review_submitted')).toBe(true);
 const empty:any=await resources.search({type:'activity',project_id:project.id,start:'2000-01-01',end:'2000-01-07'});expect(empty.items).toHaveLength(0);
 await expect(resources.search({type:'activity',start:'2026-02-31'})).rejects.toThrow('有效');
});
it('digest handles Shanghai midnight, inherited/relative deadlines and excludes completed tasks from urgency',()=>{
 const data=secretaryDigest([{id:'p',name:'新骨营',events:[{id:'e',canonical_name:'开营',time_spec:{date:{value:'2026-10-20'}}}],tasks:[{id:'t',event_id:'e',project_id:'p',title:'场地',deadline_spec:{mode:'relative',offset_days:-5},workspace:{state:'todo'}},{id:'done',event_id:'e',project_id:'p',title:'通知',deadline_spec:{mode:'inherit'},workspace:{state:'done'}}]}],new Date('2026-10-14T17:00:00Z'));
 expect(data.as_of).toBe('2026-10-15');expect(data.groups[0].tasks[0]).toMatchObject({deadline:'2026-10-15',days_to_deadline:0,attention:'近期截止'});
 expect(data.groups[0].tasks[1].attention).toBeNull();
});
