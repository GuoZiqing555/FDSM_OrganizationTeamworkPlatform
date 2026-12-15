import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const port=3901+Math.floor(Math.random()*100);
const base=`http://127.0.0.1:${port}/api`;
const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'org-os-ai-offline-'));
const env={...process.env,NODE_ENV:'test',PORT:String(port),API_HOST:'127.0.0.1',DATA_DIR:dataDir,
  BOOTSTRAP_ADMIN_PASSWORD:'admin12345',AI_API_KEY:'offline-test-key',AI_BASE_URL:'http://127.0.0.1:9',AI_MODEL:'unavailable-model',
  DATABASE_URL:'',S3_BUCKET:'',VIRUS_SCAN_COMMAND:''};
const child=spawn(process.execPath,['apps/api/dist/main.js'],{cwd:process.cwd(),env,stdio:['ignore','pipe','pipe']});
let output='';
child.stdout.on('data',chunk=>output=(output+chunk.toString()).slice(-2000));
child.stderr.on('data',chunk=>output=(output+chunk.toString()).slice(-2000));
async function request(route,token,method='GET',body) {
  const headers={...(token?{Authorization:`Bearer ${token}`}:{})};
  if(body&&!(body instanceof FormData))headers['Content-Type']='application/json';
  return fetch(`${base}/${route}`,{method,headers,body:body instanceof FormData?body:body?JSON.stringify(body):undefined});
}
async function data(route,token,method='GET',body) {
  const response=await request(route,token,method,body);
  if(!response.ok)throw new Error(`${route}: ${response.status} ${await response.text()}`);
  return response.json();
}
try {
  let ready=false;
  for(let i=0;i<60;i++) {
    if(child.exitCode!==null||child.signalCode!==null)throw new Error(output);
    try {if((await fetch(`${base}/health`)).ok){ready=true;break;}}catch{}
    await new Promise(resolve=>setTimeout(resolve,500));
  }
  assert.ok(ready,'API did not start');
  const token=(await data('auth/login','', 'POST',{username:'admin',password:'admin12345'})).token;
  const source=await data('sources/text',token,'POST',{title:'模型故障测试',text:'今天讨论了新活动，但还没有确定方案。'});
  const failed=await request(`sources/${source.id}/analyze`,token,'POST',{});
  assert.ok(failed.status>=500,'Unavailable model should fail without writing formal objects');
  assert.equal((await data(`sources/${source.id}`,token)).id,source.id);
  const project=await data('projects',token,'POST',{name:'人工工作项目'});
  const event=await data(`projects/${project.id}/events`,token,'POST',{canonical_name:'人工活动',time_spec:{date:{value:'2026-10-18',certainty:'confirmed'}}});
  const task=await data('tasks',token,'POST',{project_id:project.id,event_id:event.id,title:'制作活动资料',template_key:'file'});
  const started=await data(`tasks/${task.id}/transitions`,token,'POST',{to:'in_progress',expected_version:task.version});
  const form=new FormData();form.append('file',new Blob(['人工制作完成'],{type:'text/plain'}),'result.txt');
  const uploaded=await data(`tasks/${task.id}/assets`,token,'POST',form);
  assert.equal((await data(`tasks/${task.id}`,token)).workflow_state,'in_review');
  await data(`assets/${uploaded.asset_id}/versions/${uploaded.version_id}/review`,token,'POST',{decision:'approved'});
  const inReview=await data(`tasks/${task.id}`,token);
  await data(`tasks/${task.id}/transitions`,token,'POST',{to:'done',expected_version:inReview.version});
  assert.equal((await data(`tasks/${task.id}`,token)).workflow_state,'done');
  assert.ok((await data('calendar',token)).dated.some(item=>item.id===event.id));
  console.log(JSON.stringify({model_failure_isolated:true,source_preserved:true,manual_workflow_completed:true}));
} finally {
  if(child.exitCode===null&&child.signalCode===null) {
    const done=new Promise(resolve=>child.once('exit',resolve));
    child.kill();await done;
  }
}
