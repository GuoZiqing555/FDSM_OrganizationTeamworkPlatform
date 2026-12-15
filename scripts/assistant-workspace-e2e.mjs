import {configureTestOrganization,fixtureAccount} from './test-organization.mjs';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {PGlite} from '@electric-sql/pglite';

let queue=[],modelCalls=0,lastInput,releaseHeld;const unexpectedModelCalls=[];
const model=createServer(async(req,res)=>{
 let body='';for await(const part of req)body+=part;
 try{
  lastInput=JSON.parse(body);modelCalls++;
  assert.match(lastInput.input[0].content,/asset.attach/);
  assert.equal(lastInput.text.format.name,'system_operation_plan');
  assert.equal(body.includes('password_hash'),false);
  assert.ok(queue.length,'Unexpected model call');
  const response=queue.shift();
  if(response.stream){delete response.stream;res.writeHead(200,{'Content-Type':'text/event-stream'});res.write(`data: ${JSON.stringify({type:'response.output_text.delta',delta:JSON.stringify({public_update:response.public_update}).slice(0,-1)+','})}\n\n`);await new Promise(resolve=>{releaseHeld=resolve;});res.end(`data: ${JSON.stringify({type:'response.completed',response:{id:'resp_stream',object:'response',status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_text',text:JSON.stringify(response)}]}]}})}\n\n`);return;}
  if(response.http_status){res.writeHead(response.http_status,{'Content-Type':'application/json',...(response.headers||{})});res.end(JSON.stringify({error:{message:'temporary upstream failure'}}));return;}
  if(response.hold){delete response.hold;await new Promise(resolve=>{releaseHeld=resolve;});}
  res.writeHead(200,{'Content-Type':'application/json'});
  res.end(JSON.stringify({id:'resp_plan',object:'response',status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_text',text:JSON.stringify(response),annotations:[]}]}]}));
 }catch(e){unexpectedModelCalls.push(e.message);res.writeHead(500);res.end(JSON.stringify({error:{message:e.message}}));}
});
await new Promise(r=>model.listen(0,'127.0.0.1',r));
const port=5100+Math.floor(Math.random()*400),base=`http://127.0.0.1:${port}/api`;
const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'org-assistant-'));
const launchApi=()=>spawn(process.execPath,['apps/api/dist/main.js'],{cwd:process.cwd(),env:{...process.env,NODE_ENV:'test',PORT:String(port),API_HOST:'127.0.0.1',DATA_DIR:dataDir,BOOTSTRAP_ADMIN_PASSWORD:'admin12345',AI_API_KEY:'test-only',OPENAI_API_KEY:'',AI_BASE_URL:`http://127.0.0.1:${model.address().port}/v1`,AI_MODEL:'test-model',DATABASE_URL:'',S3_BUCKET:'',VIRUS_SCAN_COMMAND:''},stdio:['ignore','pipe','pipe']});
let child=launchApi();
let output='',token='';child.stdout.on('data',b=>output=(output+b).slice(-5000));child.stderr.on('data',b=>output=(output+b).slice(-5000));
async function call(route,method='GET',body,status=200,as=token,headers={}){
 const form=body instanceof FormData;
 const response=await fetch(`${base}/${route}`,{method,headers:{...headers,...(as?{Authorization:`Bearer ${as}`}:{'X-Test':'anonymous'}),...(!form&&body?{'Content-Type':'application/json'}:{})},body:body?(form?body:JSON.stringify(body)):undefined});
 const result=await response.json();assert.equal(response.status,status,`${route}: ${JSON.stringify(result)}`);return result;
}
const post=(route,body={},status=201,as=token,headers={})=>call(route,'POST',body,status,as,headers);
const answer=(mode,rest={})=>({mode,selection_scope:'single',reason:'',question:'',answer:'',choices:[],targets:[],operations:[],...rest});
const inspect=(type,id)=>answer('inspect',{targets:[{type,id}]});
const changes=(text,ops)=>answer('changes',{operations:ops.map(([kind,payload])=>({kind,payload_json:JSON.stringify(payload),evidence:text}))});
async function run(text,replies,as=token,asset_ids=[],page_context={}){
 queue=replies;const started=await post('ai/runs',{text,asset_ids,page_context},201,as);
 for(let n=0;n<450;n++){const value=await call(`ai/runs/${started.id}`,'GET',undefined,200,as);if(!['queued','running'].includes(value.status)){assert.equal(queue.length,0,JSON.stringify(value));return value;}await new Promise(r=>setTimeout(r,100));}
 throw Error('Assistant timed out\n'+output);
}
async function proposal(run){assert.equal(run.status,'completed',JSON.stringify(run.progress));assert.equal(run.proposal_ids.length,1);return call(`proposals/${run.proposal_ids[0]}`);}
async function accept(p,as=token){for(const item of p.items)await post(`proposals/items/${item.id}/review`,{decision:'accepted',expected_revision:p.revision},201,as);}
async function execute(p,key=crypto.randomUUID(),as=token){return post(`proposals/${p.id}/execute`,{expected_revision:p.revision},201,as,{'Idempotency-Key':key});}
try{
 for(let i=0;i<120;i++){if(child.exitCode!==null)throw Error(output);try{if((await fetch(`${base}/health`)).ok)break;}catch{}await new Promise(r=>setTimeout(r,500));}
 token=(await post('auth/login',{username:'admin',password:'admin12345'})).token;
 await configureTestOrganization((path,options)=>call(path,options?.method,options?.body));
 const project=await post('projects',{name:'新骨营'}),event=await post(`projects/${project.id}/events`,{canonical_name:'开营仪式'});
 const retryText='把新骨营说明改成用于重试连接测试';const retryRun=await run(retryText,[{http_status:503},changes(retryText,[['project.update',{target_id:project.id,patch:{summary:'用于重试连接测试'}}]])]);assert.ok(retryRun.progress.some((entry)=>/重新连接/.test(entry.message)));await proposal(retryRun);assert.equal((await call(`projects/${project.id}`)).summary,null);
 const task=await post('tasks',{project_id:project.id,event_id:event.id,title:'出席领导老师',template_key:'leaders'});
 const looseText='请在未分类下新增任务：核对名单';
 const loosePayload={project_id:'00000000-0000-4000-8000-000000000001',event_id:'00000000-0000-4000-8000-000000000002',title:'核对名单',template_key:'note'};
 const preview=await proposal(await run(looseText,[changes(looseText,[['task.create',loosePayload]])]));
 assert.equal(preview.items[0].payload.event_id,loosePayload.event_id);
 const beforeBriefing=modelCalls;
 const briefingRun=await run('给我跟进一下新骨营',[
  answer('search',{queries:[{type:'overview',text:'',project_id:project.id,event_id:null,offset:0,mine:false,start:null,end:null}]}),
  answer('answer',{answer:'开营仪式目前仍在准备阶段。出席领导老师标记为待办，活动时间也还没有确定，建议先确认活动日期与邀请名单。',targets:[{type:'task',id:task.id}]})]);
 assert.equal(briefingRun.status,'completed');assert.equal(modelCalls-beforeBriefing,2,'Overview is synthesized without an extra cosmetic model call');
 assert.ok(lastInput.input.some(m=>m.content.includes('task_count')&&m.content.includes('开营仪式')),'The model receives grouped facts');
 assert.equal(briefingRun.proposal_ids.length,0,'A briefing does not create a change draft');
 const weeklyRun=await run('总结上周的工作',[
  answer('search',{queries:[{type:'activity',text:'',project_id:project.id,event_id:null,offset:0,mine:false,start:'2026-10-05',end:'2026-10-11'}]}),
  answer('answer',{answer:'10月5日至11日的当前可访问工作记录为空，不能据此判断没有开展工作。',targets:[]})]);
 assert.equal(weeklyRun.status,'completed');assert.equal(weeklyRun.proposal_ids.length,0);
 const person=await post('people',{username:'zhao',display_name:'赵伟韬',...fixtureAccount('teacher')});
 const hierarchyText='开营仪式要准备海报、主持人和签到表，补全这三个任务';
 const hierarchyRun=await run(hierarchyText,[changes(hierarchyText,[['event.create',{project_id:project.id,canonical_name:'海报'}],['event.create',{project_id:project.id,canonical_name:'主持人'}],['event.create',{project_id:project.id,canonical_name:'签到表'}]]),changes(hierarchyText,[['task.create',{project_id:project.id,event_id:event.id,title:'海报',template_key:'poster'}],['task.create',{project_id:project.id,event_id:event.id,title:'主持人',template_key:'person-5'}],['task.create',{project_id:project.id,event_id:event.id,title:'签到表',template_key:'material-5'}]])]);
 const hierarchyDraft=await proposal(hierarchyRun);
 assert.ok(hierarchyRun.progress.some(p=>/层级校验/.test(p.message)),'Misclassified events trigger repair');
 assert.ok(hierarchyDraft.items.every(i=>i.kind==='task.create'&&i.payload.event_id===event.id),'Preparations remain tasks under one event');
 assert.equal((await call(`projects/${project.id}`)).events.length,1,'Rejected event plan never creates extra events');
 assert.ok(hierarchyRun.progress.some(p=>p.activity==='hierarchy'));
 assert.ok(hierarchyRun.progress.some(p=>p.activity==='preview'&&/尚未写入/.test(p.message)));
 const examText='新建考试，11月12日14:00到16:00，地点：A101';
 const examRun=await run(examText,[changes(examText,[['event.create',{project_id:project.id,canonical_name:'考试'}]]),changes(examText,[['event.create',{project_id:project.id,canonical_name:'考试',time_spec:{date:{value:'2026-11-12',certainty:'confirmed'},time_of_day:{start:'14:00',end:'16:00',certainty:'confirmed'}},location_spec:{value:'A101',certainty:'confirmed'}}]])]);
 let examDraft=await proposal(examRun);assert.ok(examRun.progress.some(p=>/活动信息校验/.test(p.message)));
 const eventItem=examDraft.items[0],timeRow=eventItem.payload.preview.rows.find(r=>r.label==='活动时间');assert.equal(timeRow.edit.field,'time_spec');
 await post(`ai/proposals/${examDraft.id}/edit`,{expected_revision:examDraft.revision,item_id:timeRow.edit.item_id,field:timeRow.edit.field,value:{...timeRow.edit.value,time_of_day:{start:'14:30',end:'16:30',certainty:'confirmed'}}});
 examDraft=await call(`proposals/${examDraft.id}`);await accept(examDraft);const examDone=await execute(examDraft),examId=examDone.results[0].target_id;
 const examEvent=(await call(`projects/${project.id}`)).events.find(e=>e.canonical_name==='考试');assert.ok(examEvent);assert.equal(examEvent.time_spec.time_of_day.start,'14:30');assert.equal(examEvent.location_spec.value,'A101');
 const examTaskText='考试要准备试卷命题与考试内容准备，记录要求：覆盖第一章';
 const examTaskRun=await run(examTaskText,[changes(examTaskText,[['task.create',{project_id:project.id,event_id:examEvent.id,title:'试卷命题与考试内容准备',template_key:'blank-3'}]]),changes(examTaskText,[['task.create',{project_id:project.id,event_id:examEvent.id,title:'试卷',template_key:'material-exam',component_changes:[{action:'add',fields:{type:'text',label:'命题要求',text:'覆盖第一章'}}]}]])]);
 let examTaskDraft=await proposal(examTaskRun);assert.ok(examTaskRun.progress.some(p=>/任务模板校验/.test(p.message)));
 const examRows=examTaskDraft.items[0].payload.preview.rows,contentRow=examRows.find(r=>r.label==='命题要求 · 内容');assert.equal(contentRow.after,'覆盖第一章');assert.ok(contentRow.edit.field.startsWith('component:'));
 await post(`ai/proposals/${examTaskDraft.id}/edit`,{expected_revision:examTaskDraft.revision,item_id:contentRow.edit.item_id,field:contentRow.edit.field,value:'覆盖第一、二章'});
 examTaskDraft=await call(`proposals/${examTaskDraft.id}`);await accept(examTaskDraft);await execute(examTaskDraft);
 const examTask=(await call(`events/${examEvent.id}`)).tasks.find(t=>t.title==='试卷');assert.equal(examTask.workspace.template_key,'material-exam');assert.ok(examTask.workspace.components.some(c=>c.type==='upload'));assert.ok(examTask.workspace.components.some(c=>c.text==='覆盖第一、二章'));
 const moveExam='考试日期改到11月13日';const moveDraft=await proposal(await run(moveExam,[changes(moveExam,[['event.update',{target_id:examEvent.id,patch:{time_spec:{date:{value:'2026-11-13',certainty:'confirmed'}}}}]])]));
 await accept(moveDraft);await execute(moveDraft);const moved=await call(`events/${examEvent.id}`);assert.equal(moved.time_spec.time_of_day.start,'14:30');assert.equal(moved.location_spec.value,'A101');
 const people=await call('people');
 const zhao=people.find(p=>p.display_name==='赵伟韬');assert.ok(zhao);
 const taskBefore=await call(`tasks/${task.id}`),cid=taskBefore.workspace.components[0].id;
 const fastText='把出席领导老师任务改为已完成';let callsBefore=modelCalls;
 const fast=await proposal(await run(fastText,[changes(fastText,[['task.update',{target_id:task.id,patch:{workspace:{state:'done'}}}]])],token,[],{task_id:task.id}));
 assert.equal(modelCalls-callsBefore,1,'A contextual simple update needs one model call');
 assert.ok(lastInput.input.some(m=>m.content.includes('current_page')&&m.content.includes(task.id)));
 assert.equal(fast.items[0].payload.preview.hierarchy.project.key,`project:${project.id}`);
 assert.equal(fast.items[0].payload.preview.hierarchy.event.key,`event:${event.id}`);
 assert.equal(fast.items[0].payload.preview.hierarchy.target.key,`task:${task.id}`);
 const explanation='已经定位到开营仪式的出席人员任务。我会保留名单，只把完成状态调整为蓝色供你确认。';
 queue=[{...changes(fastText,[['task.update',{target_id:task.id,patch:{workspace:{state:'done'}}}]]),public_update:explanation,stream:true}];releaseHeld=undefined;
 const streamRun=await post('ai/runs',{text:fastText,page_context:{task_id:task.id}});let liveUpdate;
 try{
  for(let n=0;n<120;n++){liveUpdate=await call(`ai/runs/${streamRun.id}`);if(liveUpdate.progress.some(p=>p.kind==='commentary'&&p.message===explanation))break;await new Promise(r=>setTimeout(r,100));}
  assert.ok(liveUpdate.progress.some(p=>p.kind==='commentary'&&p.message===explanation),'Explanation arrives before complete plan');
  assert.equal(liveUpdate.status,'running');assert.equal(liveUpdate.proposal_ids.length,0);
  assert.ok(liveUpdate.progress.some(p=>p.provider?.phase==='connected'),'Response headers are reported');
  assert.ok(liveUpdate.progress.some(p=>p.provider?.phase==='streaming'),'Stream receipt is reported');
  for(let n=0;n<110;n++){
   liveUpdate=await call(`ai/runs/${streamRun.id}`);
   if(liveUpdate.progress.at(-1)?.provider?.heartbeat)break;
   await new Promise(r=>setTimeout(r,100));
  }
  assert.equal(liveUpdate.progress.at(-1)?.provider?.phase,'streaming','A heartbeat must not revert to waiting for the API');
  assert.equal(liveUpdate.progress.at(-1)?.message,explanation,'The latest explanation survives heartbeat updates');
  assert.equal(liveUpdate.status,'running');assert.equal(liveUpdate.proposal_ids.length,0,'Partial content cannot create an approval');
 }finally{releaseHeld?.();}
 for(let n=0;n<120;n++){liveUpdate=await call(`ai/runs/${streamRun.id}`);if(!['running','queued'].includes(liveUpdate.status))break;await new Promise(r=>setTimeout(r,100));}
 await proposal(liveUpdate);assert.equal(liveUpdate.progress.filter(p=>p.kind==='commentary'&&p.message===explanation).length,1,'Streamed explanation is not repeated as a new commentary on completion');
 callsBefore=modelCalls;
 await proposal(await run(fastText,[answer('search',{queries:[{type:'task',text:'出席领导老师',event_id:event.id}]}),changes(fastText,[['task.update',{target_id:task.id,patch:{workspace:{state:'done'}}}]])]));
 assert.equal(modelCalls-callsBefore,2,'Narrow search returns full detail without a separate inspect call');
 const searchFeedback=lastInput.input.map(m=>{try{return JSON.parse(m.content);}catch{return null;}}).find(m=>m?.search_results);
 assert.equal(searchFeedback.records[0].detail.id,task.id);assert.equal(searchFeedback.records[0].detail.version,taskBefore.version);
 assert.ok((await call('ai/runs')).some(r=>r.progress.some(p=>p.activity==='search'&&/正在查找/.test(p.message))),'Search is reported before executing the lookup');
 assert.equal((await call(`tasks/${task.id}`)).workspace.state,taskBefore.workspace.state,'Planning does not write real task state');
 const text='新骨营的开营仪式的出席人员定为赵伟韬了';
 const p=await proposal(await run(text,[inspect('task',task.id),changes(text,[['task.update',{target_id:task.id,patch:{workspace:{assignee_ids:[zhao.id]}},component_changes:[{action:'update',id:cid,fields:{text:'赵伟韬'}}]}]])]));
 assert.equal((await call(`tasks/${task.id}`)).version,taskBefore.version,'Preview rolls back task state');
 const rows=p.items[0].payload.preview.rows;
 assert.ok(rows.some(r=>r.label==='负责人'&&r.before==='未关联'&&r.after==='赵伟韬'));
 assert.ok(rows.some(r=>r.label==='出席名单 · 内容'&&r.after==='赵伟韬'));
 assert.ok(rows.some(r=>r.label==='任务状态'&&r.after==='正在进行'),'automatic progress included');
 assert.equal((await execute(p)).results.length,0,'unapproved writes blocked');
 await post(`proposals/items/${p.items[0].id}/review`,{decision:'accepted',expected_revision:p.revision,modified_payload:{patch:{title:'伪造'}}},400);
 await accept(p);const key=crypto.randomUUID(),done=await execute(p,key);assert.deepEqual(await execute(p,key),done);
 const after=await call(`tasks/${task.id}`);assert.deepEqual(after.workspace.assignee_ids,[zhao.id]);assert.equal(after.workspace.components[0].text,'赵伟韬');
 const modify='取消出席名单子任务的关联人，并把任务改为红色';
 const sub=await proposal(await run(modify,[inspect('task',task.id),changes(modify,[['task.update',{target_id:task.id,patch:{workspace:{state:'todo'}},component_changes:[{action:'update',id:cid,fields:{assignee_ids:[]}}]}]])]));
 await accept(sub);await execute(sub);assert.equal((await call(`tasks/${task.id}`)).workspace.state,'todo');
 const form=new FormData();form.append('file',new Blob(['活动策划资料'],{type:'text/plain'}),'plan.txt');
 const upload=await post('assets/upload',form);
 const fileTask=await post('tasks',{project_id:project.id,event_id:event.id,title:'策划案',template_key:'plan'});
 const archive='把 plan.txt 上传到新骨营开营仪式的策划案';
 const fp=await proposal(await run(archive,[inspect('task',fileTask.id),changes(archive,[['asset.attach',{target_id:fileTask.id,asset_id:upload.asset_id}]])],token,[upload.asset_id]));
 assert.equal((await call(`tasks/${fileTask.id}`)).uploads.length,0,'preview must not attach file');
 assert.ok(fp.items[0].payload.preview.rows.some(r=>r.label==='上传记录'&&r.after.includes('plan.txt')));
 await accept(fp);await execute(fp);const uploaded=await call(`tasks/${fileTask.id}`);
 assert.equal(uploaded.uploads.length,1);assert.equal(uploaded.uploads[0].component_id,uploaded.workspace.components[0].id);assert.equal(uploaded.workspace.components[0].state,'in_progress');
 const create='创建一个新项目并在其中创建活动和上传文件任务';
 const cp=await proposal(await run(create,[changes(create,[['project.create',{name:'新建项目'}],['event.create',{project_ref:1,canonical_name:'新活动'}],['task.create',{project_ref:1,event_ref:2,title:'上传文件',template_key:'file'}],['asset.attach',{target_ref:3,asset_id:upload.asset_id}]])]));
 const cpKey=crypto.randomUUID();
 const cpResult=await post(`proposals/${cp.id}/accept-execute`,{expected_revision:cp.revision,item_ids:[cp.items[3].id]},201,token,{'Idempotency-Key':cpKey});
 assert.equal(cpResult.results.length,4,'adopting the upload executes project, event and task prerequisites');
 assert.deepEqual((await post(`proposals/${cp.id}/accept-execute`,{expected_revision:cp.revision,item_ids:[cp.items[3].id]},201,token,{'Idempotency-Key':cpKey})).results,cpResult.results,'retry is idempotent');
 const rename='把新骨营改名为新骨营第七期';
 const rp=await proposal(await run(rename,[inspect('project',project.id),changes(rename,[['project.update',{target_id:project.id,patch:{name:'新骨营第七期'}}]])]));
 await accept(rp);await call(`projects/${project.id}`,'PATCH',{expected_version:project.version,name:'人工改名'});
 assert.equal((await execute(rp)).results[0].status,'conflicted');
 assert.equal((await call(`projects/${project.id}`)).name,'人工改名');
 const relative=await post('tasks',{project_id:project.id,event_id:event.id,title:'确定场地',deadline_spec:{mode:'relative',offset_days:-7,locked:false}});
 const dateText='开营仪式改到2026年11月10日';
 const dp=await proposal(await run(dateText,[inspect('event',event.id),changes(dateText,[['event.update',{target_id:event.id,patch:{time_spec:{date:{value:'2026-11-10',certainty:'confirmed'}}}}]])]));
 assert.equal(dp.items[0].payload.preview.rows.find(r=>r.label==='活动时间').after_value.date.value,'2026-11-10','Preview exposes typed date for readable UI');
 assert.equal(dp.items[0].payload.preview.rows.find(r=>r.label==='确定场地 · 截止日期').value_type,'deadline','Inherited date changes retain readable metadata');
 assert.ok(dp.items[0].payload.preview.rows.some(r=>r.label==='确定场地 · 截止日期'&&r.after.includes('2026-11-03')));
 await accept(dp);await execute(dp);assert.equal((await call(`tasks/${relative.id}`)).deadline_spec.effective_date,'2026-11-03');
 const fixText='把人工改名项目改为第八期';
 const repaired=await proposal(await run(fixText,[inspect('project',project.id),changes(fixText,[['project.update',{target_id:project.id,patch:{invalid_field:'第八期'}}]]),changes(fixText,[['project.update',{target_id:project.id,patch:{name:'第八期'}}]])]));
 assert.equal(repaired.items[0].payload.patch.name,'第八期');
 await post('people',{username:'manager',display_name:'部长',...fixtureAccount('manager')});
 const manager=(await post('auth/login',{username:'manager',password:'12345'})).token;
 const deletion='删除人工改名项目';
 const denied=await run(deletion,[inspect('project',project.id),changes(deletion,[['project.delete',{target_id:project.id}]])],manager);
 assert.equal(denied.status,'failed');assert.equal(denied.proposal_ids.length,0);assert.match(denied.progress.at(-1).message,/权限/);
 await post('people',{username:'leader',display_name:'领导',...fixtureAccount('leader')});
 const leader=(await post('auth/login',{username:'leader',password:'12345'})).token;
 const read=await run('查看策划案',[inspect('task',fileTask.id),answer('view',{targets:[{type:'task',id:fileTask.id}]})],leader);assert.equal(read.status,'completed');assert.equal(read.proposal_ids.length,0);
 const write='把策划案标记完成';
 const blocked=await run(write,[inspect('task',fileTask.id),changes(write,[['task.update',{target_id:fileTask.id,patch:{workspace:{state:'done'}}}]])],leader);assert.equal(blocked.status,'failed');assert.equal(blocked.proposal_ids.length,0);
 const confidential=await post('tasks',{project_id:project.id,event_id:event.id,title:'保密任务',workspace:{allowed_tags:['admin']}});
 const invisible=await run('查看保密任务',[inspect('task',confidential.id),answer('clarify',{question:'未找到可访问的任务，请提供其它线索。'})],manager);assert.equal(invisible.status,'completed');assert.equal(invisible.proposal_ids.length,0);assert.equal(lastInput.input[1].content.includes(confidential.id),false,'Unreadable task omitted from model catalogue');
 for(const [text,reason] of [['今天天气怎么样','unrelated'],['帮我写新骨营通知','delegated_work'],['生成一个 Word 文件给我下载','unsupported']]){const r=await run(text,[answer('refuse',{reason})]);assert.equal(r.status,'completed');assert.equal(r.proposal_ids.length,0);}
 const clarify=await run('把这个任务交给同名的人',[answer('clarify',{question:'请提供关联人员所在部门。'})]);assert.match(clarify.progress.at(-1).message,/部门/);
 const view=await run('查看策划案',[inspect('task',fileTask.id),answer('view',{targets:[{type:'task',id:fileTask.id}]})]);assert.ok(view.progress.at(-1).links[0].href.includes(fileTask.id));assert.equal(view.proposal_ids.length,0);
 const invented=await run('修改任务',[inspect('task',crypto.randomUUID()),answer('clarify',{question:'任务未找到，请提供任务名称。'})]);assert.equal(invented.status,'completed');assert.equal(invented.phase,'waiting_question');
 // Read/search more than three rounds, including custom task metadata and root-level project tasks.
 const longRead=await run('查询模板并核对项目里的实际任务',[
  answer('search',{queries:[{type:'template',text:'通知',offset:0}]}),answer('guide',{chapter:'tasks'}),inspect('project',project.id),inspect('event',event.id),answer('answer',{answer:'已查到通知模板与项目任务。',targets:[{type:'project',id:project.id}]})]);
 assert.equal(longRead.status,'completed');
 assert.ok(lastInput.input.some(m=>m.content.includes('出席名单')),'project/task components are visible');
 const reviseText='项目改名为测试新一期，策划案备注为稍后补充';
 let draft=await proposal(await run(reviseText,[changes(reviseText,[['project.update',{target_id:project.id,patch:{name:'测试新一期'}}],['task.update',{target_id:fileTask.id,patch:{notes:'稍后补充'}}]])]));
 await accept(draft);
 const stable=draft.items[0].payload.operation.stable_id,otherId=draft.items[1].id;
 const edited=await post(`ai/proposals/${draft.id}/edit`,{expected_revision:draft.revision,item_id:stable,field:'name',value:'直接编辑后的项目'});
 assert.equal(edited.revision,2);draft=await call(`proposals/${draft.id}`);
 assert.equal(draft.items[0].review_status,'pending');assert.equal(draft.items[1].id,otherId);assert.equal(draft.items[1].review_status,'accepted','Unrelated decision survives revision');
 await post(`proposals/items/${draft.items[0].id}/review`,{decision:'accepted',expected_revision:1},409);
 await post(`proposals/${draft.id}/execute`,{expected_revision:1},409,token,{'Idempotency-Key':crypto.randomUUID()});
 const revisedText='项目名字还是用第三期，其他保持';
 const revisionRun=await run(revisedText,[answer('revise',{answer:'只调整项目名称，保留策划案备注。',revisions:[{item_id:stable,action:'replace',operation:{kind:'project.update',payload_json:JSON.stringify({target_id:project.id,patch:{name:'第三期'}}),evidence:revisedText}}]})]);
 assert.equal(revisionRun.proposal_ids[0],draft.id,'Natural language revises the same draft');draft=await call(`proposals/${draft.id}`);assert.equal(draft.revision,3);assert.equal(draft.items[1].review_status,'accepted');
 await accept(draft);await execute(draft);assert.equal((await call(`projects/${project.id}`)).name,'第三期');assert.equal((await call(`tasks/${fileTask.id}`)).notes,'稍后补充');
 // New online-document operations share task ACLs and rollback previews.
 const docTask=await post('tasks',{project_id:project.id,event_id:event.id,title:'报名文档',template_key:'document'}),docDetail=await call(`tasks/${docTask.id}`),docComponent=docDetail.workspace.components[0].id;
 const documentText='新建空白报名问卷并关联报名文档任务，先别发布';
 const docPlan=await proposal(await run(documentText,[changes(documentText,[['document.create',{kind:'survey',title:'报名问卷',task_id:docTask.id,component_id:docComponent}]])]));
 assert.equal((await call(`documents?task_id=${docTask.id}`)).items.length,0,'Document preview does not create a document');await accept(docPlan);const docId=(await execute(docPlan)).results[0].entity_id;
 assert.equal((await call(`documents/${docId}`)).published,false);
 const copyText='复制报名问卷，命名为下一次报名';
 const copyPlan=await proposal(await run(copyText,[changes(copyText,[['document.copy',{target_id:docId,title:'下一次报名'}]])]));await accept(copyPlan);const copyId=(await execute(copyPlan)).results[0].entity_id;
 assert.equal((await call(`documents/${copyId}`)).title,'下一次报名');assert.equal((await call(`documents/${docId}`)).title,'报名问卷');
 // Dependent document actions resolve real IDs, including a task created in this batch.
 const chainedText='建立在线文档任务并新建表格，命名为执行清单';
 const chained=await proposal(await run(chainedText,[changes(chainedText,[['task.create',{project_id:project.id,event_id:event.id,title:'在线文档',template_key:'document'}],['document.create',{kind:'sheet',title:'初始表格',task_ref:1}],['document.rename',{target_ref:2,title:'执行清单'}]])]));
 const chainedResult=await post(`proposals/${chained.id}/accept-execute`,{expected_revision:chained.revision},201,token,{'Idempotency-Key':crypto.randomUUID()});assert.equal(chainedResult.results.length,3);assert.ok(chainedResult.results.every(r=>r.status==='completed'));
 const chainedDocument=await call(`documents/${chainedResult.results[1].entity_id}`);assert.equal(chainedDocument.title,'执行清单');assert.equal(chainedDocument.task_id,chainedResult.results[0].entity_id);
 const renameText='先改名为中间名称，再改名为最终名称';const renameChain=await proposal(await run(renameText,[changes(renameText,[['document.rename',{target_id:copyId,title:'中间名称'}],['document.rename',{target_id:copyId,title:'最终名称'}]])]));await accept(renameChain);assert.ok((await execute(renameChain)).results.every(r=>r.status==='completed'));assert.equal((await call(`documents/${copyId}`)).title,'最终名称');
 // Activity agenda edits and review dispatch are not executed during preview.
 const agendaText='活动流程记录为开场和授课';
 const agendaPlan=await proposal(await run(agendaText,[changes(agendaText,[['event.agenda',{target_id:event.id,items:[{title:'开场'},{title:'授课'}]}]])]));await accept(agendaPlan);await execute(agendaPlan);assert.equal((await call(`events/${event.id}`)).agenda.length,2);
 const reviewTask=await post('tasks',{project_id:project.id,event_id:event.id,title:'送审试验',template_key:'note'}),reviewDetail=await call(`tasks/${reviewTask.id}`),reviewComponent=crypto.randomUUID();
 await call(`tasks/${reviewTask.id}`,'PATCH',{expected_version:reviewDetail.version,workspace:{assignee_ids:[zhao.id],components:[{id:reviewComponent,type:'review',label:'送审',state:'todo',text:'',assignee_ids:[],asset_ids:[]}]}});
 const reviewText='将送审试验任务提交审核';
 const reviewPlan=await proposal(await run(reviewText,[changes(reviewText,[['task.submit_review',{target_id:reviewTask.id,component_id:reviewComponent,comment:'请审核'}]])]));
 assert.equal((await call(`tasks/${reviewTask.id}/reviews`)).length,0);await accept(reviewPlan);await execute(reviewPlan);assert.equal((await call(`tasks/${reviewTask.id}/reviews`)).length,1);
 // Other domain operations keep their real API behavior and rollback previews.
 const secondEvent=await post(`projects/${project.id}/events`,{canonical_name:'闭营仪式'}),orderBefore=(await call(`projects/${project.id}`)).events.map(e=>e.id),order=[...orderBefore].reverse();
 const orderText='将现有节点倒序排列';const orderPlan=await proposal(await run(orderText,[changes(orderText,[['project.reorder',{target_id:project.id,event_ids:order}]])]));assert.deepEqual((await call(`projects/${project.id}`)).events.map(e=>e.id),orderBefore);await accept(orderPlan);await execute(orderPlan);assert.deepEqual((await call(`projects/${project.id}`)).events.map(e=>e.id),order);
 const unbindText='将下一次报名问卷解除任务绑定';const unbindPlan=await proposal(await run(unbindText,[changes(unbindText,[['document.bind',{target_id:copyId,task_id:null}]])]));await accept(unbindPlan);await execute(unbindPlan);assert.equal((await call(`documents/${copyId}`)).task_id,null);
 const removeText='将最终名称文档移入回收站';const removePlan=await proposal(await run(removeText,[changes(removeText,[['document.delete',{target_id:copyId}]])]));await accept(removePlan);await execute(removePlan);await call(`documents/${copyId}`,'GET',undefined,404);
 const restoreText='恢复刚删除的最终名称文档';const restorePlan=await proposal(await run(restoreText,[changes(restoreText,[['document.restore',{target_id:copyId}]])]));await accept(restorePlan);await execute(restorePlan);assert.equal((await call(`documents/${copyId}`)).title,'最终名称');
 const withdrawText='撤回送审试验的本轮送审';const round=(await call(`tasks/${reviewTask.id}/reviews`))[0];const withdrawPlan=await proposal(await run(withdrawText,[changes(withdrawText,[['task.withdraw_review',{target_id:reviewTask.id,round_id:round.id}]])]));await accept(withdrawPlan);await execute(withdrawPlan);assert.equal((await call(`tasks/${reviewTask.id}/reviews`)).length,0);
 // Fresh requests with an idempotency key cannot start a duplicate model run.
 queue=[answer('clarify',{question:'请选择要维护的项目',choices:[{id:'one',label:'本期项目',description:'继续'}]})];const requestId=crypto.randomUUID(),firstRequest=await post('ai/runs',{text:'处理这个事项',request_id:requestId}),again=await post('ai/runs',{text:'处理这个事项',request_id:requestId});assert.equal(firstRequest.id,again.id);
 for(let n=0;n<150;n++){const r=await call(`ai/runs/${firstRequest.id}`);if(r.status==='completed')break;await new Promise(r=>setTimeout(r,100));}
 queue=[answer('answer',{answer:'已记录本次选择。'})];const answered=await post('ai/runs',{text:'本期项目',reply_to:firstRequest.id,choice_id:'one'});for(let n=0;n<150;n++){const r=await call(`ai/runs/${answered.id}`);if(r.status==='completed')break;await new Promise(r=>setTimeout(r,100));}
 await post('ai/runs',{text:'本期项目',reply_to:firstRequest.id,choice_id:'one'},409);
 // Retry only transient provider failures; never replay approved tools.
 const beforeExhausted=modelCalls,exhausted=await run('检查服务连接',Array.from({length:6},()=>({http_status:503})));
 assert.equal(exhausted.status,'failed');assert.equal(modelCalls-beforeExhausted,6);assert.equal(exhausted.proposal_ids.length,0);assert.match(exhausted.progress.at(-1).message,/5 次/);
 const beforeAuth=modelCalls,authFailed=await run('检查连接权限',[{http_status:401}]);assert.equal(authFailed.status,'failed');assert.equal(modelCalls-beforeAuth,1);assert.match(authFailed.progress.at(-1).message,/密钥|权限/);
 // A long request keeps progress visible without adding an endless list of heartbeats.
 queue=[{...answer('clarify',{question:'长请求已返回，请选择事项。'}),hold:true}];releaseHeld=undefined;
 const slow=await post('ai/runs',{text:'读取这份较长的资料'});let slowStatus;
 for(let n=0;n<230;n++){slowStatus=await call(`ai/runs/${slow.id}`);if(slowStatus.progress.some(p=>p.provider?.phase==='waiting'&&p.provider.elapsedMs>=16000))break;await new Promise(r=>setTimeout(r,100));}
 assert.ok(releaseHeld);assert.equal(slowStatus.progress.filter(p=>p.provider?.phase==='waiting').length,1);assert.ok(slowStatus.progress.some(p=>p.provider?.elapsedMs>=16000));releaseHeld();
 for(let n=0;n<100;n++){slowStatus=await call(`ai/runs/${slow.id}`);if(slowStatus.status==='completed')break;await new Promise(r=>setTimeout(r,100));}assert.equal(slowStatus.status,'completed');
 // Stop during backoff, before a second provider call can start.
 queue=[{http_status:503,headers:{'retry-after-ms':'2500'}}];const beforeCancelRetry=modelCalls,backoff=await post('ai/runs',{text:'检查重连期间取消'});let inBackoff=false;
 for(let n=0;n<100;n++){if((await call(`ai/runs/${backoff.id}`)).progress.some(p=>p.provider?.phase==='retry_wait')){inBackoff=true;break;}await new Promise(r=>setTimeout(r,50));}
 assert.ok(inBackoff);await post(`ai/runs/${backoff.id}/cancel`,{});await new Promise(r=>setTimeout(r,3000));assert.equal(modelCalls-beforeCancelRetry,1);
 // Cancelling a slow model response must not publish its late mutation plan.
 const cancelText='创建一个稍后取消的项目';queue=[{...changes(cancelText,[['project.create',{name:'稍后取消'}]]),hold:true}];releaseHeld=undefined;
 const cancelling=await post('ai/runs',{text:cancelText});for(let n=0;n<150&&!releaseHeld;n++)await new Promise(r=>setTimeout(r,50));assert.ok(releaseHeld);
 await post(`ai/runs/${cancelling.id}/cancel`,{});releaseHeld();await new Promise(r=>setTimeout(r,400));
 const cancelled=await call(`ai/runs/${cancelling.id}`);assert.equal(cancelled.status,'cancelled');assert.equal(cancelled.proposal_ids.length,0);
 // A process restart recovers a durable run, without an extra user submission.
 queue=[{...answer('clarify',{question:'恢复前的问题'}),hold:true}];releaseHeld=undefined;
 const recovering=await post('ai/runs',{text:'检查后台中断后能否继续'});for(let n=0;n<150&&!releaseHeld;n++)await new Promise(r=>setTimeout(r,50));assert.ok(releaseHeld);
 const stopped=new Promise(r=>child.once('exit',r));child.kill();await stopped;releaseHeld();
 const persisted=new PGlite(path.join(dataDir,'postgres'));await persisted.query("UPDATE ai_workspace_runs SET lease_until=now()-interval '1 second' WHERE id=$1",[recovering.id]);await persisted.close();
 queue=[answer('clarify',{question:'后台已恢复，请选择后续事项。',choices:[{id:'continue',label:'继续',description:'保留当前目标'}]})];child=launchApi();child.stdout.on('data',b=>output=(output+b).slice(-5000));child.stderr.on('data',b=>output=(output+b).slice(-5000));
 for(let i=0;i<120;i++){if(child.exitCode!==null)throw Error(output);try{if((await fetch(`${base}/health`)).ok)break;}catch{}await new Promise(r=>setTimeout(r,200));}
 let recovered;for(let n=0;n<150;n++){recovered=await call(`ai/runs/${recovering.id}`);if(recovered.status==='completed')break;await new Promise(r=>setTimeout(r,100));}
 assert.equal(recovered.status,'completed',JSON.stringify(recovered.progress));assert.match(recovered.progress.at(-1).message,/恢复/);
 assert.deepEqual(unexpectedModelCalls,[],'No fixture gaps may be hidden by provider retries');
 console.log(JSON.stringify({assistant_workspace:true,modelCalls,actual_diff:true,rollback_preview:true,approval:true,assignees:true,components:true,manual_state:true,upload_history:true,dependent_creates:true,conflict:true,permissions:true,refusal:true,clarification:true,read_only_links:true,relative_deadlines:true,parameter_repair:true,confidentiality:true,long_loop:true,direct_revision:true,natural_revision:true,preserved_decisions:true,stale_approval_blocked:true,document_create_copy:true,agenda:true,task_review:true,request_idempotency:true,choice_replay_blocked:true,cancel_late_response:true,restart_recovery:true}));
}finally{
 if(child.exitCode===null&&child.signalCode===null){const stopped=new Promise(r=>child.once('exit',r));child.kill();await stopped;}
 await new Promise(r=>model.close(r));
}
