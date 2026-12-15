// Optional: one real model request using .env, with synthetic data in an isolated database.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
const port=4800+Math.floor(Math.random()*100);
const base=`http://127.0.0.1:${port}/api`;
const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'org-os-ai-live-'));
const child=spawn(process.execPath,['apps/api/dist/main.js'],{cwd:process.cwd(),env:{...process.env,
  NODE_ENV:'test',PORT:String(port),API_HOST:'127.0.0.1',DATA_DIR:dataDir,BOOTSTRAP_ADMIN_PASSWORD:'LiveTest2026!',
  DATABASE_URL:'',S3_BUCKET:'',VIRUS_SCAN_COMMAND:''},stdio:['ignore','pipe','pipe']});
let token='',output='';
child.stdout.on('data',x=>output=(output+x).slice(-2000));child.stderr.on('data',x=>output=(output+x).slice(-2000));
async function call(route,body,headers={}){
  const res=await fetch(`${base}/${route}`,{method:body?'POST':'GET',headers:{...headers,Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
  const data=await res.json();assert.ok(res.ok,`${route}: ${res.status} ${JSON.stringify(data)}`);return data;
}
try {
  let ready=false;
  for(let i=0;i<120;i++){
    if(child.exitCode!==null)throw Error('API exited before startup');
    try{if((await fetch(`${base}/health`)).ok){ready=true;break;}}catch{}
    await new Promise(r=>setTimeout(r,500));
  }
  assert.ok(ready,'API startup timed out');
  token=(await call('auth/login',{username:'admin',password:'LiveTest2026!'})).token;
  const project=await call('projects',{name:'AI真实联调'});
  const result=await call('ai/prepare',{project_id:project.id,text:'请帮我把整理讲座反馈记到待办里'});
  assert.equal(result.analysis_mode,'model');
  const proposal=await call(`proposals/${result.proposal_id}`);
  assert.equal(proposal.items.length,1);assert.equal(proposal.items[0].payload.title,'整理讲座反馈');
  assert.equal((await call(`projects/${project.id}`)).tasks.length,0);
  await call(`proposals/items/${proposal.items[0].id}/review`,{decision:'accepted'});
  const done=await call(`proposals/${proposal.id}/execute`,{},{'Idempotency-Key':crypto.randomUUID()});
  assert.equal(done.results[0].status,'completed');
  assert.equal((await call(`tasks/${done.results[0].entity_id}`)).title,'整理讲座反馈');
  console.log(JSON.stringify({live_model:true,analysis_mode:result.analysis_mode,title:'整理讲座反馈',human_review_then_execute:true}));
} finally {
  if(child.exitCode===null&&child.signalCode===null){const stopped=new Promise(r=>child.once('exit',r));child.kill();await stopped;}
}
