import {beforeAll,afterAll,describe,it,expect,vi} from 'vitest';
import {PGlite} from '@electric-sql/pglite';
import {randomUUID} from 'node:crypto';
import * as schemas from './schema';

const storage=vi.hoisted(()=>({client:null as any}));
vi.mock('./db',()=>({
 db:{query:(sql:string,args?:any[])=>storage.client.query(sql,args),transaction:(fn:any)=>storage.client.transaction(fn)},
 many:async(sql:string,args:any[]=[],tx:any=storage.client)=>(await tx.query(sql,args)).rows,
 one:async(sql:string,args:any[]=[],tx:any=storage.client)=>(await tx.query(sql,args)).rows[0]??null,
 inTransaction:(tx:any,fn:any)=>tx?fn(tx):storage.client.transaction(fn),
}));
import {createProject,createEvent,createTask,updateTask} from './work';
import {eventDeadlines,saveEventDeadlines} from './event-deadlines';
import {createProposal,acceptAndExecute,proposalDetail,reviewItem} from './proposals';
import type {Actor} from './security';
let admin:Actor;
const query=async(sql:string,args:any[]=[])=> (await storage.client.query(sql,args)).rows;
const taskDetail=async(id:string)=>(await query('SELECT * FROM tasks WHERE id=$1',[id]))[0];
beforeAll(async()=>{
 vi.spyOn(Date,'now').mockReturnValue(Date.parse('2026-10-14T12:00:00+08:00'));
 storage.client=new PGlite();
 await storage.client.exec(schemas.schema);
 const id=randomUUID();
 await query("INSERT INTO accounts(id,username,password_hash,role,identity,display_name) VALUES($1,'deadline-admin','test','admin','系统管理员','管理员')",[id]);
 admin={id,username:'deadline-admin',display_name:'管理员',role:'admin',identity:'系统管理员',org_unit:null};
},30000);
afterAll(async()=>{await storage.client?.close();vi.restoreAllMocks();});

async function fixture(){
 const project=await createProject(admin,{name:'DDL测试'});
 const first=await createEvent(admin,{project_id:project.id,canonical_name:'首场线下',time_spec:{date:{value:'2026-11-30',certainty:'confirmed'}}});
 const event=await createEvent(admin,{project_id:project.id,canonical_name:'本次活动',time_spec:{date:{value:'2026-12-07',certainty:'tentative'},end_date:{value:'2026-12-08'}}});
 const task=async(key:string,extra:any={})=>createTask(admin,{project_id:project.id,event_id:event.id,title:key,template_key:key,...extra});
 return {project,first,event,task};
}
const payload=(data:any,items:any[],redundancy=100)=>({expected_event_version:data.event_version,redundancy,items});
const recommended=(row:any)=>({id:row.id,expected_version:row.version,date:row.recommended_date,source:'recommendation'});

describe('DDL management against real transaction storage',()=>{
 it('recommends from templates, first offline date and working calendar; excludes photos',async()=>{
  const f=await fixture();const plan=await f.task('plan'),security=await f.task('security'),photo=await f.task('upload'),print=await f.task('namecards');
  await query("INSERT INTO workday_overrides(day,is_workday) VALUES('2026-12-04',false) ON CONFLICT(day) DO UPDATE SET is_workday=false");
  const data=await eventDeadlines(admin,f.event.id,100);
  expect(data.rows.find(r=>r.id===plan.id)?.recommended_date).toBe('2026-11-16');
  expect(data.rows.find(r=>r.id===security.id)?.recommended_date).toBe('2026-12-03');
  expect(data.rows.find(r=>r.id===print.id)?.recommended_date).toBe('2026-12-06');
  expect(data.rows.some(r=>r.id===photo.id)).toBe(false);
  const saved=await saveEventDeadlines(admin,f.event.id,payload(data,data.rows.map(recommended)));
  expect(saved.items).toHaveLength(3);
  expect((await taskDetail(print.id)).deadline_spec).toMatchObject({manual:false,source:'recommendation',date:{value:'2026-12-06'}});
  expect((await query("SELECT id FROM audit_logs WHERE entity_id=$1 AND action='update'",[print.id])).length).toBe(1);
  expect((await eventDeadlines(admin,f.event.id,0)).rows.find(r=>r.id===print.id)?.manual).toBe(false);
 });
 it('protects task-page edits, explicitly cleared dates and old manually set deadlines',async()=>{
  const f=await fixture(),task=await f.task('notice'),legacy=await f.task('namecards',{deadline_spec:{mode:'absolute',date:{value:'2026-12-01',certainty:'confirmed'}}});
  let data=await eventDeadlines(admin,f.event.id,100),row=data.rows.find(r=>r.id===task.id)!;
  await saveEventDeadlines(admin,f.event.id,payload(data,[recommended(row)]));
  let detail=await taskDetail(task.id);
  // Whole-dialog autosave of an unchanged deadline must not turn it into a manual lock.
  await updateTask(admin,task.id,{expected_version:detail.version,title:'通知改名',deadline_spec:detail.deadline_spec});
  expect((await eventDeadlines(admin,f.event.id)).rows.find(r=>r.id===task.id)?.manual).toBe(false);
  detail=await taskDetail(task.id);
  await updateTask(admin,task.id,{expected_version:detail.version,deadline_spec:{mode:'absolute',date:{value:'2026-12-02',certainty:'confirmed'}}});
  data=await eventDeadlines(admin,f.event.id,100);row=data.rows.find(r=>r.id===task.id)!;
  expect(row.manual).toBe(true);expect(data.rows.find(r=>r.id===legacy.id)?.manual).toBe(true);
  await expect(saveEventDeadlines(admin,f.event.id,payload(data,[recommended(row)]))).rejects.toThrow('手动设置');
  detail=await taskDetail(task.id);
  await updateTask(admin,task.id,{expected_version:detail.version,deadline_spec:{mode:'absolute',date:{value:null,certainty:'unknown'},manual:true}});
  row=(await eventDeadlines(admin,f.event.id)).rows.find(r=>r.id===task.id)!;
  expect(row.date).toBeNull();expect(row.manual).toBe(true);
 });
 it('rolls back the whole batch on stale versions, invalid dates or a task from another event',async()=>{
  const f=await fixture(),first=await f.task('notice'),second=await f.task('namecards');
  const data=await eventDeadlines(admin,f.event.id,100),rows=[first,second].map(t=>data.rows.find(r=>r.id===t.id)!);
  await updateTask(admin,second.id,{expected_version:1,title:'修改后的席卡'});
  await expect(saveEventDeadlines(admin,f.event.id,payload(data,rows.map(recommended)))).rejects.toThrow('已修改');
  expect((await taskDetail(first.id)).version).toBe(1);
  const current=await eventDeadlines(admin,f.event.id,100);
  await expect(saveEventDeadlines(admin,f.event.id,payload(current,[{...recommended(rows[0]),date:'2026-02-31'}]))).rejects.toThrow('日期无效');
  await expect(saveEventDeadlines(admin,f.event.id,payload(current,[null]))).rejects.toThrow('任务列表无效');
  await expect(saveEventDeadlines(admin,f.event.id,payload(current,[{...recommended(rows[0]),id:randomUUID()}]))).rejects.toThrow('不属于');
  await expect(saveEventDeadlines(admin,f.event.id,{...payload(current,[recommended(rows[0])]),expected_event_version:0})).rejects.toThrow('活动已修改');
  await expect(saveEventDeadlines({...admin,role:'guest'},f.event.id,payload(current,[recommended(rows[0])]))).rejects.toThrow('权限');
  expect((await taskDetail(first.id)).version).toBe(1);
 });
 it('retains manual selections and blocks undated or ended events on reads and writes',async()=>{
  const f=await fixture();const task=await f.task('notice');let data=await eventDeadlines(admin,f.event.id);
  await saveEventDeadlines(admin,f.event.id,payload(data,[{id:task.id,expected_version:1,date:'2026-12-05',source:'manual'}]));
  data=await eventDeadlines(admin,f.event.id,0);expect(data.rows[0].manual).toBe(true);expect(data.rows[0].date).toBe('2026-12-05');
  const event=await createEvent(admin,{project_id:f.project.id,event_type:'milestone',canonical_name:'不设日期'});
  const unsetTask=await createTask(admin,{project_id:f.project.id,event_id:event.id,title:'待办',template_key:'note'});
  await expect(eventDeadlines(admin,event.id)).rejects.toThrow('尚未设置日期');
  await expect(saveEventDeadlines(admin,event.id,{expected_event_version:1,items:[{id:unsetTask.id,expected_version:1,date:'2026-12-05',source:'manual'}]})).rejects.toThrow('尚未设置日期');
  const ended=await createEvent(admin,{project_id:f.project.id,canonical_name:'已结束',time_spec:{date:{value:'2020-01-01',certainty:'confirmed'}}});
  const endedTask=await createTask(admin,{project_id:f.project.id,event_id:ended.id,title:'待办',template_key:'note'});
  await expect(eventDeadlines(admin,ended.id)).rejects.toThrow('已经结束');
  await expect(saveEventDeadlines(admin,ended.id,{expected_event_version:1,items:[{id:endedTask.id,expected_version:1,date:'2026-12-05',source:'manual'}]})).rejects.toThrow('已经结束');
  const today=await createEvent(admin,{project_id:f.project.id,canonical_name:'当天活动',time_spec:{date:{value:'2026-10-14'},time_of_day:{start:'09:00',end:'11:00'}}});
  await expect(eventDeadlines(admin,today.id)).rejects.toThrow('已经结束');
  expect((await taskDetail(endedTask.id)).version).toBe(1);
 });
});

async function draft(operations:any[],actor=admin){
 const source=randomUUID();
 await query("INSERT INTO sources(id,kind,title,content_text,sha256,created_by) VALUES($1,'assistant_workspace','测试','测试','test',$2)",[source,actor.id]);
 const result=await createProposal(source,null,'审批测试',operations.map(([kind,payload,depends_on=[]])=>({kind,payload,depends_on,label:kind,evidence:[],confidence:1,risk:kind.endsWith('.delete')?'high':'medium'})),{version:2});
 return proposalDetail(admin,result.id);
}
describe('one-step proposal adoption',()=>{
 it('recursively adopts only the selected dependency closure, including rejected prerequisites and refs',async()=>{
  const p=await draft([
   ['project.create',{name:'自动前置项目'}],
   ['event.create',{project_ref:1,canonical_name:'自动前置活动'}],
   ['task.create',{project_ref:1,event_ref:2,title:'通知',template_key:'notice'}],
   ['project.create',{name:'不应顺带执行'}],
  ]);
  await reviewItem(admin,p.items[0].id,'rejected',undefined,p.revision);
  await reviewItem(admin,p.items[3].id,'accepted',undefined,p.revision);
  const key=randomUUID(),result=await acceptAndExecute(admin,p.id,[p.items[2].id],key,p.revision);
  expect(result.results.map((r:any)=>r.sequence)).toEqual([1,2,3]);
  expect(result.results.every((r:any)=>r.status==='completed')).toBe(true);
  expect((await proposalDetail(admin,p.id)).items[3].execution_status).toBe('pending');
  expect(await acceptAndExecute(admin,p.id,[p.items[2].id],key,p.revision)).toEqual(result);
  expect((await query("SELECT id FROM projects WHERE name='自动前置项目'")).length).toBe(1);
 });
 it('adopts all including high-risk operations, but preserves the originating user permissions',async()=>{
  const project=await createProject(admin,{name:'可删除项目'});
  const p=await draft([['project.delete',{target_id:project.id,base_entity_version:1}]]);
  expect((await acceptAndExecute(admin,p.id,undefined,randomUUID(),p.revision)).results[0].status).toBe('completed');
  expect((await query('SELECT deleted_at FROM projects WHERE id=$1',[project.id]))[0].deleted_at).not.toBeNull();
  const id=randomUUID();await query("INSERT INTO accounts(id,username,password_hash,role,display_name) VALUES($1,'approval-staff','test','staff','干事')",[id]);
  const untouched=await createProject(admin,{name:'无权删除的项目'});
  const denied=await draft([['project.create',{name:'必须回滚'}],['project.delete',{target_id:untouched.id,base_entity_version:1}]],{...admin,id,role:'staff'});
  await expect(acceptAndExecute(admin,denied.id,undefined,randomUUID(),denied.revision)).rejects.toThrow('权限');
  expect((await query("SELECT id FROM projects WHERE name='必须回滚'")).length).toBe(0);
  expect((await proposalDetail(admin,denied.id)).items.every(i=>i.review_status==='pending')).toBe(true);
 });
 it('blocks dependent changes on conflicts without creating orphan tasks',async()=>{
  const project=await createProject(admin,{name:'版本冲突'});
  const p=await draft([['project.update',{target_id:project.id,base_entity_version:999,patch:{name:'覆盖'}}],['task.create',{project_ref:1,title:'不应创建',template_key:'note'}]]);
  const result=await acceptAndExecute(admin,p.id,[p.items[1].id],randomUUID(),p.revision);
  expect(result.results.map((r:any)=>r.status)).toEqual(['conflicted','blocked']);
  expect((await query("SELECT id FROM tasks WHERE title='不应创建'")).length).toBe(0);
 });
 it('rejects stale revisions, empty selections, missing or forward dependencies without changing review status',async()=>{
  const p=await draft([['project.create',{name:'不能执行'}]]);
  expect(()=>acceptAndExecute(admin,p.id,[],randomUUID(),p.revision)).toThrow('有效');
  await expect(acceptAndExecute(admin,p.id,[randomUUID()],randomUUID(),p.revision)).rejects.toThrow('不属于');
  await expect(acceptAndExecute(admin,p.id,undefined,randomUUID(),p.revision-1)).rejects.toThrow('草案已更新');
  const invalid=await draft([['project.create',{name:'非法依赖'},[2]],['project.create',{name:'后置项目'}]]);
  await expect(acceptAndExecute(admin,invalid.id,[invalid.items[0].id],randomUUID(),invalid.revision)).rejects.toThrow('顺序无效');
  expect((await proposalDetail(admin,invalid.id)).items[0].review_status).toBe('pending');
 });
});
