import {sampleMinutes,paragraphCount} from './sample-minutes.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const apiPort=3601+Math.floor(Math.random()*150);
const webPort=3801+Math.floor(Math.random()*150);
const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'org-os-web-smoke-'));
const apiBase=`http://127.0.0.1:${apiPort}/api`;
const webBase=`http://127.0.0.1:${webPort}`;
const root=process.cwd();
const processes=[];
function launch(file,args,cwd,env) {
  let output='';
  const child=spawn(process.execPath,[file,...args],{cwd,env,stdio:['ignore','pipe','pipe']});
  child.stdout.on('data',chunk=>output=(output+chunk.toString()).slice(-3000));
  child.stderr.on('data',chunk=>output=(output+chunk.toString()).slice(-3000));
  processes.push(child);
  return {child,getOutput:()=>output};
}
async function ready(url,processInfo) {
  for(let i=0;i<80;i++) {
    if(processInfo.child.exitCode!==null||processInfo.child.signalCode!==null)
      throw new Error(`Server exited early: ${processInfo.getOutput()}`);
    try {if((await fetch(url)).ok)return;}catch{}
    await new Promise(resolve=>setTimeout(resolve,500));
  }
  throw new Error(`Server did not start: ${processInfo.getOutput()}`);
}
async function stop(child) {
  if(child.exitCode!==null||child.signalCode!==null)return;
  const done=new Promise(resolve=>child.once('exit',resolve));
  child.kill();await done;
}
try {
  const api=launch(path.join(root,'apps/api/dist/main.js'),[],root,{...process.env,NODE_ENV:'test',
    PORT:String(apiPort),API_HOST:'127.0.0.1',DATA_DIR:dataDir,BOOTSTRAP_ADMIN_PASSWORD:'admin12345',
    AI_API_KEY:'',OPENAI_API_KEY:'',AI_BASE_URL:'',DATABASE_URL:'',S3_BUCKET:'',VIRUS_SCAN_COMMAND:''});
  await ready(`${apiBase}/health`,api);
  const nextCli=path.join(root,'node_modules/next/dist/bin/next');
  const web=launch(nextCli,['start','-p',String(webPort),'-H','127.0.0.1'],path.join(root,'apps/web'),
    {...process.env,NODE_ENV:'production',API_UPSTREAM:`http://127.0.0.1:${apiPort}`});
  await ready(`${webBase}/login`,web);
  const routes=['/','/login','/projects','/tasks','/calendar','/people','/assets','/admin/templates',
    '/proposals','/proposals/new','/notifications','/settings','/admin','/ai','/directory','/gallery','/reports',
    '/library','/organization','/volunteers','/images'];
  for(const route of routes) {
    const response=await fetch(`${webBase}${route}`);
    assert.equal(response.status,200,`Page ${route}`);
    assert.match(response.headers.get('content-type')||'',/text\/html/,`Page ${route} type`);
  }
  const health=await (await fetch(`${webBase}/api/health`)).json();
  assert.equal(health.status,'ok');
  const login=await fetch(`${webBase}/api/auth/login`,{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({username:'admin',password:'admin12345'})});
  assert.equal(login.status,201);
  const {token}=await login.json();
  const me=await (await fetch(`${webBase}/api/me`,{headers:{Authorization:`Bearer ${token}`}})).json();
  assert.equal(me.role,'admin');
  const authHeaders={Authorization:`Bearer ${token}`};
  const notifications=await fetch(`${webBase}/api/notifications?page=0`,{headers:authHeaders});
  assert.equal(notifications.status,200);
  const notificationPage=await notifications.json();
  assert.ok(Array.isArray(notificationPage.items));
  const unread=await fetch(`${webBase}/api/notifications/unread-count`,{headers:authHeaders});
  assert.equal(unread.status,200);
  assert.equal(typeof (await unread.json()).count,'number');
  const readAll=await fetch(`${webBase}/api/notifications/read-all`,{method:'PATCH',headers:authHeaders});
  assert.equal(readAll.status,200);
  const bytes=await sampleMinutes();
  const form=new FormData();form.append('file',new Blob([bytes]),'示例活动纪要.docx');
  const upload=await fetch(`${webBase}/api/sources/file`,{method:'POST',headers:{Authorization:`Bearer ${token}`},body:form});
  if(upload.status!==201)throw new Error(`Source upload: ${upload.status} ${await upload.text()}`);
  const source=await upload.json();
  assert.equal(source.paragraph_count,paragraphCount);
  const direct=await fetch(`${apiBase}/sources/${source.id}`,{headers:{Authorization:`Bearer ${token}`}});
  assert.equal(direct.status,200,'Runtime API_UPSTREAM must target the isolated API');
  async function post(route,body){
    const response=await fetch(`${webBase}/api/${route}`,{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify(body)});
    const result=await response.json();assert.equal(response.status,201,JSON.stringify(result));return result;
  }
  const project=await post('projects',{name:'代理联调'});
  const prepared=await post('ai/prepare',{project_id:project.id,text:'新增任务：确认演示设备'});
  assert.equal(prepared.item_count,1);
  const preview=await fetch(`${webBase}/proposals/${prepared.proposal_id}`);assert.equal(preview.status,200);
  console.log(JSON.stringify({production_pages:routes.length,proxy_login:true,proxy_multipart:true,proxy_ai_prepare:true,runtime_upstream:true}));
} finally {
  for(const child of processes.reverse())await stop(child);
}
