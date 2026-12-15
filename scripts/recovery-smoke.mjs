import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';

const root=await fs.mkdtemp(path.join(os.tmpdir(),'org-os-recovery-'));
const dataDir=path.join(root,'live');
const copyDir=path.join(root,'snapshot');
const port=3501+Math.floor(Math.random()*200);
const base=`http://127.0.0.1:${port}/api`;
const env={...process.env,NODE_ENV:'test',PORT:String(port),DATA_DIR:dataDir,API_HOST:'127.0.0.1',
  BOOTSTRAP_ADMIN_PASSWORD:'admin12345',AI_API_KEY:'',OPENAI_API_KEY:'',AI_BASE_URL:'',DATABASE_URL:'',S3_BUCKET:'',VIRUS_SCAN_COMMAND:''};
let server;
async function start() {
  let output='';
  server=spawn(process.execPath,['apps/api/dist/main.js'],{cwd:process.cwd(),env,stdio:['ignore','pipe','pipe']});
  server.stdout.on('data',chunk=>output+=chunk.toString());
  server.stderr.on('data',chunk=>output+=chunk.toString());
  for(let i=0;i<60;i++) {
    if(server.exitCode!==null) throw new Error(`API exited early: ${output.slice(-2000)}`);
    try {if((await fetch(`${base}/health`)).ok)return;}catch{}
    await new Promise(resolve=>setTimeout(resolve,500));
  }
  throw new Error(`API did not start: ${output.slice(-2000)}`);
}
async function stop() {
  if(!server||server.exitCode!==null||server.signalCode!==null)return;
  const done=new Promise(resolve=>server.once('exit',resolve));
  server.kill();
  await done;
}
async function call(route,token,method='GET',body) {
  const res=await fetch(`${base}/${route}`,{method,headers:{...(token?{Authorization:`Bearer ${token}`}:{}) ,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
  if(!res.ok)throw new Error(`${route}: ${res.status} ${await res.text()}`);
  return res.json();
}
async function inspect(directory) {
  const db=new PGlite(path.join(directory,'postgres'));
  const notifications=await db.query('SELECT count(*)::int AS count FROM notifications');
  const projection=await db.query("SELECT count(*)::int AS count FROM calendar_projection WHERE source_type='event'");
  const projects=await db.query("SELECT count(*)::int AS count FROM projects WHERE name='恢复演练项目'");
  await db.close();
  return {notifications:notifications.rows[0].count,projection:projection.rows[0].count,projects:projects.rows[0].count};
}

try {
  await start();
  const admin=(await call('auth/login','', 'POST',{username:'admin',password:'admin12345'})).token;
  const staff=await call('people',admin,'POST',{username:'recovery_staff',password:'test-password-123',display_name:'恢复演练执行者',role:'staff'});
  const project=await call('projects',admin,'POST',{name:'恢复演练项目'});
  const event=await call(`projects/${project.id}/events`,admin,'POST',{canonical_name:'恢复演练活动',time_spec:{date:{value:'2026-10-18',certainty:'confirmed'}}});
  await call('tasks',admin,'POST',{project_id:project.id,event_id:event.id,title:'准备材料',assignee_account_id:staff.id});
  const staffToken=(await call('auth/login','', 'POST',{username:staff.username,password:'test-password-123'})).token;
  for(let i=0;i<30;i++) {
    if((await call('notifications',staffToken)).length)break;
    await new Promise(resolve=>setTimeout(resolve,500));
  }
  await new Promise(resolve=>setTimeout(resolve,1200));
  await stop();
  const database=new PGlite(path.join(dataDir,'postgres'));
  const initialNotifications=await database.query('SELECT count(*)::int AS count FROM notifications');
  const initialProjection=await database.query("SELECT count(*)::int AS count FROM calendar_projection WHERE source_type='event'");
  assert.equal(initialNotifications.rows[0].count,1);
  assert.equal(initialProjection.rows[0].count,1);
  await database.query("UPDATE outbox_events SET processed_at=NULL WHERE event_type IN ('TaskChanged','EventChanged')");
  await database.close();
  await fs.cp(dataDir,copyDir,{recursive:true});
  await start();
  await new Promise(resolve=>setTimeout(resolve,2000));
  await stop();
  const replayed=await inspect(dataDir);
  const restored=await inspect(copyDir);
  assert.deepEqual(replayed,{notifications:1,projection:1,projects:1});
  assert.deepEqual(restored,{notifications:1,projection:1,projects:1});
  console.log(JSON.stringify({outbox_replay_idempotent:true,snapshot_restored:true,...replayed}));
} finally {
  await stop();
}
