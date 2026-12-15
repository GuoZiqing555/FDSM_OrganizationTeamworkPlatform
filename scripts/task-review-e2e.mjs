import {configureTestOrganization,fixtureAccount} from './test-organization.mjs';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
const dir=await fs.mkdtemp(path.join(os.tmpdir(),'task-review-'));
const settingsPath=path.join(dir,'settings.json');
const organizationSettings={name:'审核测试',workspace_mode:'three_level',features:{review:true,ai:true,documents:true,project_templates:true},
 quota_bytes:1024**3,max_upload_mib:256};
async function setPlatformFlags(flags){
 Object.assign(organizationSettings.features,flags);
 await fs.writeFile(settingsPath,JSON.stringify(organizationSettings));
}
await setPlatformFlags({});
const port=5100+Math.floor(Math.random()*400),base=`http://127.0.0.1:${port}/api`;
const server=spawn(process.execPath,['apps/api/dist/main.js'],{env:{...process.env,PORT:String(port),DATA_DIR:dir,NODE_ENV:'test',BOOTSTRAP_ADMIN_PASSWORD:'admin12345',DATABASE_URL:'',AI_API_KEY:'',OPENAI_API_KEY:'',S3_BUCKET:'',VIRUS_SCAN_COMMAND:'',ORG_MANAGED_SETTINGS:settingsPath},stdio:['ignore','pipe','pipe']});
let logs='';server.stdout.on('data',v=>logs+=v);server.stderr.on('data',v=>logs+=v);
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let assertions=0;
function eq(a,b){assert.deepEqual(a,b);assertions++;}
async function req(token,route,body,method=body===undefined?'GET':'POST',status){
 const response=await fetch(`${base}/${route}`,{method,headers:{Authorization:`Bearer ${token}`,...(body instanceof FormData?{}:{'Content-Type':'application/json'})},body:body===undefined?undefined:body instanceof FormData?body:JSON.stringify(body)});
 const text=await response.text();let data;try{data=JSON.parse(text);}catch{data=text;}
 if(status){eq(response.status,status);return data;}
 assert.ok(response.ok,`${route}: ${response.status} ${text}`);return data;
}
try{
 for(let i=0;i<160;i++){if(server.exitCode!==null)throw Error(logs);try{if((await fetch(`${base}/health`)).ok)break;}catch{}await delay(250);}
 const admin=(await req('','auth/login',{username:'admin',password:'admin12345'})).token;
 await configureTestOrganization((path,options)=>req(admin,path,options?.body,options?.method));
 const users={};for(const role of ['teacher','staff','leader','guest']){
   const account=await req(admin,'people',{username:role,password:'testPassword123',display_name:role,...fixtureAccount(role,role==='teacher'?'秘书团&指导老师':'培训部')});
   users[role]={...account,...await req('','auth/login',{username:role,password:'testPassword123'})};
 }
 const presets=await req(admin,'task-templates');eq(presets.find(p=>p.key==='notice').components.map(c=>c.label),['通知内容','附件']);
 const project=await req(admin,'projects',{name:'Review integration'});
 const created=await req(admin,'tasks',{project_id:project.id,title:'通知',template_key:'notice'});const id=created.id;
 const get=()=>req(admin,`tasks/${id}`);
 async function edit(workspace){const t=await get();return req(admin,`tasks/${id}`,{expected_version:t.version,workspace},'PATCH');}
 let t=await get();await edit({components:t.workspace.components.map(c=>c.type==='text'?{...c,text:'通知正文'}:c)});
 t=await get();eq(t.workspace.state,'in_progress');eq(t.workspace.components[0].state,'in_progress');
 const form=new FormData();form.append('file',new Blob(['attachment']),'notice.txt');form.append('component_id',t.workspace.components[1].id);
 await req(admin,`tasks/${id}/assets`,form);t=await get();eq(t.workspace.components[1].state,'in_progress');
 await edit({components:t.workspace.components.map(c=>({...c,state:'done'}))});eq((await get()).workspace.state,'done');
 await edit({state:'todo'});eq((await get()).workspace.state,'todo');
 await req(admin,`tasks/${id}`);eq((await get()).workspace.state,'todo');
 t=await get();const review={id:'review-1',type:'review',label:'送审',state:'todo',text:'',asset_ids:[],assignee_ids:[users.teacher.id,users.staff.id]};
 await edit({components:[...t.workspace.components,review]});
 const r1=await req(admin,`tasks/${id}/reviews`,{component_id:review.id});eq((await get()).workspace.state,'in_progress');
 await req(admin,`tasks/${id}/reviews`,{component_id:review.id},'POST',409);
 t=await get();await edit({components:t.workspace.components.map((c,i)=>i===0?{...c,state:'todo'}:c)});
 t=await get();await edit({components:t.workspace.components.map((c,i)=>i===0?{...c,state:'done'}:c)});
 eq((await get()).workspace.state,'in_progress');
 await edit({state:'done'});eq((await get()).workspace.state,'done');
 eq((await req(users.teacher.token,'tasks')).find(t=>t.id===id).pending_review,true);
 eq((await req(users.guest.token,'tasks')).find(t=>t.id===id).pending_review,false);
 eq((await req(users.teacher.token,`tasks/${id}/reviews`))[0].can_review,true);
 await req(users.leader.token,`tasks/${id}/reviews/${r1.round_id}/actions`,{action:'commented',comment:'建议调整'},'POST',403);
 await req(users.teacher.token,`tasks/${id}/reviews/${r1.round_id}/actions`,{action:'forwarded',recipient_ids:[users.leader.id]},'POST',400);
 await req(users.teacher.token,`tasks/${id}/reviews/${r1.round_id}/actions`,{action:'commented',comment:' '},'POST',400);
 eq((await req(users.teacher.token,`tasks/${id}/reviews/${r1.round_id}/actions`,{action:'commented',comment:'建议核对名单'})).status,'pending');
 eq((await req(users.teacher.token,'tasks')).find(t=>t.id===id).pending_review,false);
 eq((await req(users.staff.token,`tasks/${id}/reviews/${r1.round_id}/actions`,{action:'commented',comment:'地点已核对'})).status,'completed');
 eq((await get()).workspace.state,'done');
 await edit({state:'todo'});eq((await get()).workspace.state,'todo');
 eq((await req(users.leader.token,'tasks')).find(t=>t.id===id).pending_review,false);
 const r2=await req(admin,`tasks/${id}/reviews`,{component_id:review.id});
 await req(users.staff.token,`tasks/${id}/reviews/${r2.round_id}/actions`,{action:'commented',comment:'补充时间'});eq((await get()).workspace.state,'in_progress');
 await req(users.teacher.token,`tasks/${id}/reviews/${r2.round_id}/actions`,{action:'commented',comment:'同步议程'});
 await edit({state:'not_needed'});eq((await get()).workspace.state,'not_needed');
 const r3=await req(admin,`tasks/${id}/reviews`,{component_id:review.id});
 await req(users.teacher.token,`tasks/${id}/reviews/${r2.round_id}/actions`,{action:'commented',comment:'旧轮次'},'POST',409);
 await Promise.all([users.teacher,users.staff].map(p=>req(p.token,`tasks/${id}/reviews/${r3.round_id}/actions`,{action:'commented',comment:'已经核对'})));
 eq((await get()).workspace.state,'in_progress');
 await edit({state:'done'});
 const history=await req(admin,`tasks/${id}/reviews`);eq(history.length,3);
 eq(history.find(r=>r.id===r2.round_id).status,'completed');
 eq(history.find(r=>r.id===r1.round_id).history.some(h=>h.action==='commented'&&h.comment==='建议核对名单'),true);
 eq((await req(users.teacher.token,'notifications')).items.some(n=>n.href.includes(id)&&n.kind==='review_pending'),false);
 const r4=await req(admin,`tasks/${id}/reviews`,{component_id:review.id});
 eq((await req(users.guest.token,'review-board')).items.find(r=>r.round_id===r4.round_id).can_process,false);
 eq((await req(admin,'review-board')).items.find(r=>r.round_id===r4.round_id).can_process,true);
 await req(admin,`tasks/${id}/reviews/${r4.round_id}/withdraw`,{});
 eq((await req(admin,`tasks/${id}/reviews`)).some(r=>r.id===r4.round_id),false);
 eq((await get()).workspace.state,'done');
 eq((await req(admin,'review-board')).items.some(r=>r.round_id===r4.round_id),false);
 eq((await req(users.teacher.token,'notifications')).items.some(n=>n.href.includes(id)&&n.kind==='review_pending'),false);
 const r5=await req(admin,`tasks/${id}/reviews`,{component_id:review.id});
 eq(Boolean(r5.round_id),true,'a withdrawn round can be resubmitted');
 await req(admin,`task/${id}`,undefined,'DELETE');await req(users.teacher.token,`tasks/${id}/reviews`,undefined,'GET',404);
 await req(admin,`admin/restore/task/${id}`,{});eq((await req(admin,`tasks/${id}/reviews`)).length,4);
 eq(await req(admin,'features'),{...organizationSettings.features,animations:true,announcement:false,component_assignees:false,component_status:false,showcase:false,workspace_mode:'three_level',task_card_mode:'full',volunteers:true,images:true,gallery:true,event_people:false,event_materials:false});
 await req(users.staff.token,'admin/features',{review:false},'PATCH',403);
 await req(admin,'admin/features',{review:false},'PATCH',403);
 const document=await req(admin,'documents',{kind:'word',title:'活动资料'});
 await setPlatformFlags({review:false,ai:false,documents:false});
 await req(admin,`tasks/${id}/reviews`,undefined,'GET',403);
 await req(admin,`tasks/${id}/reviews/${r5.round_id}/withdraw`,{},'POST',403);
 await req(users.teacher.token,`tasks/${id}/reviews/${r5.round_id}/actions`,{action:'approved'},'POST',403);
 await req(admin,'review-board',undefined,'GET',403);
 await req(admin,'ai/runs',{text:'查询活动'},'POST',403);
 await req(admin,`documents/${document.id}`,undefined,'GET',403);
 await req(admin,'tasks',{project_id:project.id,title:'在线文档',template_key:'document'},'POST',403);
 eq((await req(admin,'task-templates')).some(p=>p.key==='document'),false);
 eq((await req(users.teacher.token,'my-tasks')).review.length,0);
 eq((await req(users.teacher.token,'notifications')).items.some(n=>n.kind==='review_pending'),false);
 t=await get();
 await req(admin,`tasks/${id}`,{expected_version:t.version,workspace:{components:[...t.workspace.components,{...review,id:'new-review'}]}},'PATCH',403);
 await edit({components:t.workspace.components.filter(c=>c.type!=='review')});
 eq((await get()).workspace.components.find(c=>c.id===review.id),t.workspace.components.find(c=>c.id===review.id));
 await setPlatformFlags({review:true});
 eq((await req(admin,`tasks/${id}/reviews`)).length,4);
 await req(admin,`tasks/${id}/reviews/${r5.round_id}/withdraw`,{});
 await req(admin,`tasks/${id}/reviews`,{component_id:review.id,recipient_ids:[users.guest.id]},'POST',400);
 const explicit=await req(admin,`tasks/${id}/reviews`,{component_id:review.id,recipient_ids:[users.leader.id,users.leader.id]});
 eq((await req(admin,`tasks/${id}/reviews`)).find(r=>r.id===explicit.round_id).recipients.map(p=>p.account_id),[users.leader.id]);
 eq((await get()).workspace.components.find(c=>c.id===review.id).assignee_ids,[users.teacher.id,users.staff.id]);
 await setPlatformFlags({ai:true,documents:true});
 eq((await req(admin,`documents/${document.id}`)).title,'活动资料');
 console.log(`Task progress/review E2E: ${assertions} assertions passed; isolated data: ${dir}`);
}catch(e){console.error(logs.slice(-4000));throw e;}finally{server.kill();}
