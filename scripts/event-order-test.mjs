import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'org-os-event-order-'));
Object.assign(process.env, { NODE_ENV:'test', DATA_DIR:dir, DATABASE_URL:'', S3_BUCKET:'', AI_API_KEY:'', OPENAI_API_KEY:'' });
const require = createRequire(import.meta.url);
const { db, many, one } = require('../apps/api/dist/db.js');
const { createProject, createEvent, updateEvent, projectDetail, softDelete, restore } = require('../apps/api/dist/work.js');
try {
  await db.init();
  const actor={id:randomUUID(),username:'order-test',role:'admin',display_name:'Order test',org_unit:null};
  await db.query('INSERT INTO accounts(id,username,password_hash,role,display_name) VALUES($1,$2,$3,$4,$5)',[actor.id,actor.username,'unused',actor.role,actor.display_name]);
  const project=await createProject(actor,{name:'Event order test'});
  const add=(name,extra={})=>createEvent(actor,{project_id:project.id,canonical_name:name,time_spec:{},...extra});
  const order=async()=> (await projectDetail(actor,project.id)).events.map(e=>e.canonical_name);
  const first=await add('First',{time_spec:{date:{value:'2027-01-01'}}});
  const last=await add('Last',{time_spec:{date:{value:'2027-03-01'}}});
  const middle=await add('Undated middle',{insert_before_event_id:last.id,offline_defaults:true});
  await add('Head',{insert_before_event_id:first.id});
  await add('Tail');
  assert.deepEqual(await order(),['Head','First','Undated middle','Last','Tail']);
  const midDetail=(await projectDetail(actor,project.id)).events.find(e=>e.id===middle.id);
  assert.deepEqual(midDetail.time_spec,{});
  const tasks=await many('SELECT deadline_spec FROM tasks WHERE event_id=$1',[middle.id]);
  assert.equal(tasks.length,5);
  assert.ok(tasks.every(t=>t.deadline_spec.effective_date===null));
  let edited=await updateEvent(actor,middle.id,{expected_version:midDetail.version,time_spec:{date:{value:'2028-01-01'},time_of_day:{start:'09:00',end:'10:00'}}});
  assert.equal((await order())[2],'Undated middle','date edits must not undo manual placement');
  await updateEvent(actor,middle.id,{expected_version:edited.version,time_spec:{}});
  assert.ok((await many('SELECT deadline_spec FROM tasks WHERE event_id=$1',[middle.id])).every(t=>t.deadline_spec.effective_date===null));

  const other=await createProject(actor,{name:'Other project'});
  const foreign=await createEvent(actor,{project_id:other.id,canonical_name:'Foreign'});
  await assert.rejects(add('Invalid',{insert_before_event_id:foreign.id}),/插入位置/);
  await assert.rejects(add('Invalid ID',{insert_before_event_id:'bad-id'}),/插入位置/);
  await assert.rejects(add('Invalid date',{time_spec:{date:{value:'2027-02-30'}},insert_before_event_id:first.id}),/日期无效/);
  await assert.rejects(createEvent({...actor,role:'guest'},{project_id:project.id}),/权限/);
  assert.deepEqual(await order(),['Head','First','Undated middle','Last','Tail']);

  await softDelete(actor,'event',first.id);
  await assert.rejects(add('Deleted target',{insert_before_event_id:first.id}),/插入位置/);
  await add('Before middle',{insert_before_event_id:middle.id});
  await restore(actor,'event',first.id);
  assert.deepEqual(await order(),['Head','First','Before middle','Undated middle','Last','Tail']);
  const saved=await order();
  await db.close();
  await db.init();
  assert.deepEqual(await order(),saved,'order survives reopening the database');
  assert.equal((await one('SELECT count(*)::integer AS n FROM audit_logs WHERE entity_type=$1 AND action=$2',['event','create'])).n,7);
  console.log('PASS: head/middle/tail insertion, empty time and deadlines, validation, permissions, restore, persistence and audit.');
} finally {
  await db.close();
  if (path.dirname(path.resolve(dir))!==path.resolve(os.tmpdir()) || !path.basename(dir).startsWith('org-os-event-order-')) throw Error('Unexpected test directory');
  await fs.rm(dir,{recursive:true,force:true});
}
