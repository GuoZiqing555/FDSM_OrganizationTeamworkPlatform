import {configureTestOrganization,fixtureAccount} from './test-organization.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

// A deterministic model double tests the real Responses client and untrusted output validation.
let modelMode='valid', modelCalls=0;
const model=createServer(async(req,res)=>{
  let body=''; for await (const chunk of req) body+=chunk;
  modelCalls++;
  if(modelMode==='offline'){res.writeHead(503,{'Content-Type':'application/json'});res.end(JSON.stringify({error:{message:'offline'}}));return;}
  const input=JSON.parse(body);
  assert.equal(input.text.format.type,'json_schema');
  const result={action:'task.create',title:modelMode==='invented'?'原文没有的秘密任务':'整理讲座反馈',anchor:modelMode==='bad-anchor'?'P999':'P001'};
  res.writeHead(200,{'Content-Type':'application/json'});
  res.end(JSON.stringify({id:'resp_test',object:'response',status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_text',text:JSON.stringify(result),annotations:[]}]}]}));
});
await new Promise(resolve=>model.listen(0,'127.0.0.1',resolve));
const port=4400+Math.floor(Math.random()*300);
const base=`http://127.0.0.1:${port}/api`;
const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'org-os-ai-entry-'));
const child=spawn(process.execPath,['apps/api/dist/main.js'],{cwd:process.cwd(),env:{...process.env,
  NODE_ENV:'test',PORT:String(port),API_HOST:'127.0.0.1',DATA_DIR:dataDir,BOOTSTRAP_ADMIN_PASSWORD:'admin12345',
  AI_API_KEY:'test-only',OPENAI_API_KEY:'',AI_BASE_URL:`http://127.0.0.1:${model.address().port}/v1`,AI_MODEL:'test-model',
  DATABASE_URL:'',S3_BUCKET:'',VIRUS_SCAN_COMMAND:''},stdio:['ignore','pipe','pipe']});
let output='', token='';
child.stdout.on('data',x=>output=(output+x).slice(-4000));child.stderr.on('data',x=>output=(output+x).slice(-4000));
async function call(route,method='GET',body,expected=200,as=token,headers={}) {
  const response=await fetch(`${base}/${route}`,{method,headers:{...headers,...(as?{Authorization:`Bearer ${as}`}:{'X-Test':'anonymous'}),...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
  const result=await response.json();
  assert.equal(response.status,expected,`${route}: ${JSON.stringify(result)}`);return result;
}
const post=(route,body,expected=201,as=token,headers={})=>call(route,'POST',body,expected,as,headers);
const prepare=(text,project_id)=>post('ai/prepare',{text,project_id});
async function accept(proposal) { for(const item of proposal.items) await post(`proposals/items/${item.id}/review`,{decision:'accepted'}); }
async function execute(proposal,key=crypto.randomUUID()) {return post(`proposals/${proposal.id}/execute`,{},201,token,{'Idempotency-Key':key});}
try {
  let ready=false;
  for(let i=0;i<100;i++){
    if(child.exitCode!==null)throw Error(output);
    try{if((await fetch(`${base}/health`)).ok){ready=true;break;}}catch{}
    await new Promise(r=>setTimeout(r,500));
  }
  assert.ok(ready,output);
  token=(await post('auth/login',{username:'admin',password:'admin12345'})).token;
 await configureTestOrganization((path,options)=>call(path,options?.method,options?.body));
  const project=await post('projects',{name:'联调项目'});
  const other=await post('projects',{name:'另一个项目'});
  const event=await post(`projects/${project.id}/events`,{canonical_name:'启动会',time_spec:{date:{value:null,certainty:'unknown'},time_of_day:{start:'13:30',certainty:'confirmed'}}});
  const relative=await post('tasks',{project_id:project.id,event_id:event.id,title:'准备场地',deadline_spec:{mode:'relative',offset_days:-7,locked:false}});
  await post('tasks',{project_id:project.id,event_id:event.id,title:'锁定任务',deadline_spec:{mode:'relative',offset_days:-2,locked:true,effective_date:'2026-10-01'}});
  const roles={};
  for(const role of ['manager','teacher','staff','leader']){
    await post('people',{username:role,password:'RoleTest2026!',display_name:role,...fixtureAccount(role)});
    roles[role]=(await post('auth/login',{username:role,password:'RoleTest2026!'})).token;
  }
  await post('ai/prepare',{text:'新增任务：非法操作',project_id:project.id},401,'');
  for(const role of ['leader']) await post('ai/prepare',{text:'新增任务：非法操作',project_id:project.id},403,roles[role]);
  for(const role of ['manager','teacher','staff']){
    const result=await post('ai/prepare',{text:`新增任务：${role}工作`,project_id:project.id},201,roles[role]);
    assert.equal(result.item_count,1);
  }
  await post('ai/prepare',{text:'联调项目新增任务：准备材料',project_id:other.id},400);
  await post('ai/prepare',{text:'新增任务：准备材料',project_id:crypto.randomUUID()},400);
  assert.ok((await post('ai/prepare',{text:'新增任务：准备材料'})).proposal_id); // Unknown ownership is queued under Unclassified.
  const planned=await prepare('请把联调项目的启动会改到2026年10月18日13:30');
  const proposal=await call(`proposals/${planned.proposal_id}`);
  assert.deepEqual(proposal.items.map(x=>x.kind),['event.update','task.update']);
  assert.equal(proposal.items[1].payload.patch.deadline_spec.effective_date,'2026-10-11');
  assert.equal((await call(`events/${event.id}`)).time_spec.date.value,null,'prepare must not write business data');
  assert.equal((await execute(proposal)).results.length,0,'unreviewed proposal cannot execute');
  for(const role of ['staff','leader']){
    await post(`proposals/items/${proposal.items[0].id}/review`,{decision:'accepted'},role==='staff'?404:403,roles[role]);
    await post(`proposals/${proposal.id}/execute`,{},role==='staff'?404:403,roles[role],{'Idempotency-Key':crypto.randomUUID()});
  }
  await accept(proposal);
  const key=crypto.randomUUID();const done=await execute(proposal,key);
  assert.equal(done.results.length,2);assert.deepEqual(await execute(proposal,key),done);
  assert.equal((await call(`events/${event.id}`)).time_spec.date.value,'2026-10-18');
  assert.equal((await call(`tasks/${relative.id}`)).deadline_spec.effective_date,'2026-10-11');
  const calendar=await call('calendar');assert.ok(calendar.dated.some(x=>x.id===event.id));
  for(const date of ['2026年2月30日','2026年13月1日','2026年10月19日25:30','2026年10月19日13:75'])
    await post('ai/prepare',{text:`联调项目启动会改到${date}`},400);
  const second=await post(`projects/${project.id}/events`,{canonical_name:'总结会'});
  await post('ai/prepare',{text:'联调项目活动改到2026年10月20日'},400);
  const named=await prepare('联调项目总结会改到2026年10月20日');
  assert.equal((await call(`proposals/${named.proposal_id}`)).items[0].payload.target_id,second.id);
  const taskPlan=await prepare('新增任务：确认启动会改到2026年10月22日',project.id);
  const taskProposal=await call(`proposals/${taskPlan.proposal_id}`);
  assert.equal(taskProposal.items[0].kind,'task.create');
  await post(`proposals/items/${taskProposal.items[0].id}/review`,{decision:'accepted',modified_payload:{...taskProposal.items[0].payload,title:'确认场地与设备'}});
  const made=await execute(taskProposal);
  assert.equal((await call(`tasks/${made.results[0].entity_id}`)).title,'确认场地与设备');
  assert.equal(modelCalls,0,'explicit commands work without model calls');
  const interpreted=await prepare('请帮我把整理讲座反馈记到待办里',project.id);
  assert.equal(interpreted.analysis_mode,'model');
  const modelProposal=await call(`proposals/${interpreted.proposal_id}`);
  assert.equal(modelProposal.items[0].payload.title,'整理讲座反馈');
  for(const mode of ['invented','bad-anchor']){
    modelMode=mode;await post('ai/prepare',{text:'请帮我把整理讲座反馈记到待办里',project_id:project.id},400);
  }
  modelMode='offline';
  const unavailable=await post('ai/prepare',{text:'请帮我把整理讲座反馈记到待办里',project_id:project.id},503);
  assert.match(unavailable.message,/原始指令已保存/);
  const fallback=await prepare('新增任务：模型故障时仍可工作',project.id);assert.equal(fallback.analysis_mode,'rules');
  const conflictPlan=await prepare('联调项目启动会改到2026年10月25日');
  const conflict=await call(`proposals/${conflictPlan.proposal_id}`);await accept(conflict);
  const current=await call(`events/${event.id}`);
  await call(`events/${event.id}`,'PATCH',{expected_version:current.version,canonical_name:'启动会（更新）'});
  assert.equal((await execute(conflict)).results[0].status,'conflicted');
  assert.equal((await call(`tasks/${relative.id}`)).deadline_spec.effective_date,'2026-10-11','dependent deadline must not execute after event conflict');
  console.log(JSON.stringify({ai_entry:true,roles:5,review_before_write:true,date_and_calendar:true,relative_deadline:true,locked_deadline:true,invalid_dates_rejected:true,named_events:true,task_edit:true,idempotency:true,conflicts:true,model_contract:true,untrusted_output_rejected:true,model_outage:true}));
} finally {
  if(child.exitCode===null&&child.signalCode===null){const stopped=new Promise(r=>child.once('exit',r));child.kill();await stopped;}
  await new Promise(r=>model.close(r));
}
