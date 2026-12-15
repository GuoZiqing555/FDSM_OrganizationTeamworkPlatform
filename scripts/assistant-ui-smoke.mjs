import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {randomUUID} from 'node:crypto';
import {chromium} from '../.data/documentation-tools/node_modules/playwright-core/index.mjs';

// Real browser and API, isolated data and a local deterministic model (no paid requests).
const root=process.cwd(),data=await fs.mkdtemp(path.join(os.tmpdir(),'org-assistant-ui-'));
const out=path.join(root,'.data/assistant-ui-check');await fs.mkdir(out,{recursive:true});
const password=randomUUID(),processes=[],errors=[];let browser,token,task,mode='hold',modelStarted=false,modelAborted=false;
const model=createServer(async(req,res)=>{
 for await(const _ of req){}
 modelStarted=true;
 if(mode==='hold'){
  res.writeHead(200,{'Content-Type':'text/event-stream'});
  res.write('data: '+JSON.stringify({type:'response.output_text.delta',delta:'{"public_update":"我正在核对开营仪式下的通知任务，接下来会整理状态调整建议。",'})+'\n\n');
  res.on('close',()=>{modelAborted=true;});return;
 }
 const plan={mode:'changes',selection_scope:'single',answer:'已定位到通知任务，将状态调整为正在进行，请确认。',operations:[{kind:'task.update',payload_json:JSON.stringify({target_id:task.id,patch:{workspace:{state:'in_progress'}}}),evidence:'把通知任务改成正在进行'}]};
 res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({id:'local-response',object:'response',status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_text',text:JSON.stringify(plan),annotations:[]}]}]}));
});
await new Promise(r=>model.listen(0,'127.0.0.1',r));
const apiPort=43921,webPort=43922,base=`http://127.0.0.1:${apiPort}/api`,web=`http://127.0.0.1:${webPort}`;
function launch(file,args,cwd,env){const child=spawn(process.execPath,[file,...args],{cwd,env,windowsHide:true,stdio:['ignore','pipe','pipe']});let output='';for(const stream of [child.stdout,child.stderr])stream.on('data',b=>output=(output+b).slice(-4000));processes.push(child);return {child,output:()=>output};}
async function ready(url,service){for(let i=0;i<180;i++){if(service.child.exitCode!==null)throw Error(service.output());try{if((await fetch(url)).ok)return;}catch{}await new Promise(r=>setTimeout(r,350));}throw Error(service.output());}
async function api(route,body){const res=await fetch(base+'/'+route,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined});const value=await res.json();assert.ok(res.ok,JSON.stringify(value));return value;}
try{
 const service=launch(path.join(root,'apps/api/dist/main.js'),[],root,{...process.env,NODE_ENV:'test',PORT:String(apiPort),API_HOST:'127.0.0.1',DATA_DIR:data,DATABASE_URL:'',BOOTSTRAP_ADMIN_PASSWORD:password,AI_API_KEY:'local-test',OPENAI_API_KEY:'',AI_BASE_URL:`http://127.0.0.1:${model.address().port}/v1`,AI_MODEL:'local-model',S3_BUCKET:'',VIRUS_SCAN_COMMAND:''});await ready(base+'/health',service);
 const site=launch(path.join(root,'node_modules/next/dist/bin/next'),['start','-p',String(webPort),'-H','127.0.0.1'],path.join(root,'apps/web'),{...process.env,NODE_ENV:'production',API_UPSTREAM:`http://127.0.0.1:${apiPort}`});await ready(web+'/login',site);
 token=(await api('auth/login',{username:'admin',password})).token;
 const project=await api('projects',{name:'新骨营',owner_org_unit:'培训部'}),event=await api(`projects/${project.id}/events`,{canonical_name:'开营仪式',task_preset:'none'});
 task=await api('tasks',{project_id:project.id,event_id:event.id,title:'通知',template_key:'notice'});
 browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
 const context=await browser.newContext({viewport:{width:1440,height:1000},locale:'zh-CN',timezoneId:'Asia/Shanghai',reducedMotion:'reduce'}),page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
 await page.goto(web+'/login');await page.locator('input').nth(0).fill('admin');await page.locator('input[type=password]').fill(password);await page.getByRole('button',{name:'登录工作台',exact:true}).click();await page.waitForURL(web+'/');
 token=await page.evaluate(()=>localStorage.getItem('org_token'));
 await page.goto(web+'/ai');const input=page.getByRole('textbox',{name:'AI 指令或文件说明'});await input.fill('把新骨营开营仪式的通知任务改成正在进行');await page.getByRole('button',{name:'发送消息'}).click();
 await page.getByRole('button',{name:'停止处理'}).waitFor();
 await page.getByText('我正在核对开营仪式下的通知任务，接下来会整理状态调整建议。',{exact:true}).first().waitFor();
 assert.ok(modelStarted);await page.screenshot({path:path.join(out,'01-processing.png')});
 const colors=await page.locator('.assistant-workspace').evaluate(el=>({accent:getComputedStyle(el).getPropertyValue('--aw-accent').trim(),surface:getComputedStyle(el).getPropertyValue('--aw-surface').trim()}));assert.deepEqual(colors,{accent:'#d97757',surface:'#f7f6f2'});
 await page.getByRole('button',{name:'停止处理'}).click();await page.getByText('已停止',{exact:true}).waitFor();await page.getByRole('button',{name:'发送消息'}).waitFor();
 const cancelled=(await api('ai/runs'))[0];assert.equal(cancelled.status,'cancelled');assert.equal(cancelled.proposal_ids.length,0);assert.equal(cancelled.progress.filter(p=>p.activity==='cancelled').length,1);
 await api(`ai/runs/${cancelled.id}/cancel`,{});assert.equal((await api(`ai/runs/${cancelled.id}`)).progress.filter(p=>p.activity==='cancelled').length,1);
 for(let i=0;i<40&&!modelAborted;i++)await new Promise(r=>setTimeout(r,100));assert.ok(modelAborted,'Stop must close the model stream');
 await page.screenshot({path:path.join(out,'02-stopped.png')});
 mode='complete';await input.fill('把通知任务改成正在进行');await page.getByRole('button',{name:'发送消息'}).click();await page.getByRole('button',{name:'全部采纳并执行'}).waitFor({timeout:30000});
 await page.screenshot({path:path.join(out,'03-approval.png')});
 await page.goto(web+'/projects');await page.locator('.aw-fab').waitFor();await page.locator('.aw-fab').click();await page.getByRole('button',{name:'全部采纳并执行'}).waitFor();await page.screenshot({path:path.join(out,'04-floating.png')});
 await page.setViewportSize({width:390,height:844});await page.goto(web+'/ai');await page.getByRole('button',{name:'全部采纳并执行'}).waitFor();await page.screenshot({path:path.join(out,'05-mobile.png')});
 mode='hold';await input.fill('请重新核对通知任务');await page.getByRole('button',{name:'发送消息'}).click();await page.getByRole('button',{name:'停止处理'}).waitFor();await page.screenshot({path:path.join(out,'06-mobile-stop.png')});
 await page.getByRole('button',{name:'停止处理'}).click();await page.getByRole('button',{name:'发送消息'}).waitFor();
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'No page-level horizontal overflow');assert.deepEqual(errors,[]);
 console.log(JSON.stringify({browser:true,cancel_persisted:true,model_stream_aborted:true,cancel_idempotent:true,approval:true,desktop:true,floating:true,mobile:true,errors,screenshots:out}));
}finally{
 await browser?.close();for(const child of processes.reverse()){if(child.exitCode===null&&child.signalCode===null){const done=new Promise(r=>child.once('exit',r));child.kill();await done;}}
 model.closeAllConnections();await new Promise(r=>model.close(r));
}
