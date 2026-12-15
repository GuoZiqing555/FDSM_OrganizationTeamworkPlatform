// Opt-in semantic smoke test against the configured model, using only synthetic data.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
const port=5700+Math.floor(Math.random()*200),base=`http://127.0.0.1:${port}/api`;
const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'org-ai-live-'));
const child=spawn(process.execPath,['apps/api/dist/main.js'],{cwd:process.cwd(),env:{...process.env,NODE_ENV:'test',PORT:String(port),API_HOST:'127.0.0.1',DATA_DIR:dataDir,BOOTSTRAP_ADMIN_PASSWORD:'admin12345',DATABASE_URL:'',S3_BUCKET:'',VIRUS_SCAN_COMMAND:''},stdio:['ignore','pipe','pipe']});
let output='',token='';child.stdout.on('data',b=>output=(output+b).slice(-4000));child.stderr.on('data',b=>output=(output+b).slice(-4000));
async function call(route,body){const res=await fetch(`${base}/${route}`,{method:body?'POST':'GET',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});const data=await res.json();assert.ok(res.ok,JSON.stringify(data));return data;}
async function run(text){const r=await call('ai/runs',{text});for(let i=0;i<240;i++){const result=await call(`ai/runs/${r.id}`);if(!['running','queued'].includes(result.status)){console.log(JSON.stringify({request:text,status:result.status,messages:result.progress.map(p=>p.message)}));return result;}await new Promise(r=>setTimeout(r,500));}throw Error('Model timed out');}
async function waitRun(id){for(let i=0;i<240;i++){const result=await call(`ai/runs/${id}`);if(!['running','queued'].includes(result.status))return result;await new Promise(r=>setTimeout(r,500));}throw Error('Resume timed out');}
try{
 for(let i=0;i<120;i++){if(child.exitCode!==null)throw Error(output);try{if((await fetch(`${base}/health`)).ok)break;}catch{}await new Promise(r=>setTimeout(r,500));}
 token=(await call('auth/login',{username:'admin',password:'admin12345'})).token;
 const p=await call('projects',{name:'新骨营'}),e=await call(`projects/${p.id}/events`,{canonical_name:'开营仪式'});
 const t=await call('tasks',{project_id:p.id,event_id:e.id,title:'出席领导老师',template_key:'leaders'});
 const person=await call('people',{username:'zhao',display_name:'赵伟韬',role:'teacher'});
 const result=await run('新骨营的开营仪式的出席人员定为赵伟韬了');
 assert.equal(result.status,'completed');assert.equal(result.proposal_ids.length,1);
 const proposal=await call(`proposals/${result.proposal_ids[0]}`),rows=proposal.items.flatMap(i=>i.payload.preview.rows);
 assert.ok(rows.some(r=>r.label.includes('内容')&&r.after==='赵伟韬'),JSON.stringify(rows));
 assert.ok(rows.some(r=>r.label==='负责人'&&r.after==='赵伟韬'),JSON.stringify(rows));
 assert.equal((await call(`tasks/${t.id}`)).workspace.components[0].text,'','No write without approval');
 for(const text of ['请帮我撰写新骨营通知','请生成一个 Word 文档给我下载','今天的天气怎么样']){const result=await run(text);assert.equal(result.status,'completed');assert.equal(result.proposal_ids.length,0);}
 token=(await call('auth/login',{username:'admin',password:'admin12345'})).token;
 const missing=await run('党建大例会暂定在11月中旬，需要提上日程了');
 assert.equal(missing.status,'completed',JSON.stringify(missing));assert.equal(missing.proposal_ids.length,1,'An explicit missing project can be proposed without getting stuck');
 const create=await call(`proposals/${missing.proposal_ids[0]}`);assert.ok(create.items.some(i=>i.kind==='project.create'&&i.payload.name==='党建大例会'));
 for(const item of create.items)await call(`proposals/items/${item.id}/review`,{decision:'accepted'});
 const executed=await fetch(`${base}/proposals/${create.id}/execute`,{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json','Idempotency-Key':crypto.randomUUID()},body:'{}'});assert.equal(executed.status,201);
 const resumed=await call(`ai/proposals/${create.id}/resume`,{}),continued=await waitRun(resumed.id);
 assert.equal(continued.status,'completed',JSON.stringify(continued));console.log(JSON.stringify({request:'审批后继续',messages:continued.progress.map(p=>p.message)}));
 for(const id of continued.proposal_ids){const more=await call(`proposals/${id}`);assert.equal(more.items.some(i=>i.kind==='project.create'&&i.payload.name==='党建大例会'),false,'Do not propose the already-created project again');}
 token=(await call('auth/login',{username:'admin',password:'admin12345'})).token;
 const old=await call('projects',{name:'新骨营',semester_year:2025,semester_season:'autumn'});await call(`projects/${old.id}/events`,{canonical_name:'开营仪式'});
 const multiple=await run('新骨营开营仪式的时间是什么？');assert.equal(multiple.status,'completed');assert.equal(multiple.proposal_ids.length,0);assert.ok(multiple.progress.at(-1).choices.length>=2,'Different semesters need choices');
 console.log(JSON.stringify({live_model:true,attendee_text_and_assignment:true,three_refusal_categories:true,missing_project:true,approval_resume:true,multiple_semesters:true,isolated_database:true}));
}finally{if(child.exitCode===null&&child.signalCode===null){const stopped=new Promise(r=>child.once('exit',r));child.kill();await stopped;}}
