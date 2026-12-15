import {configureTestOrganization} from './test-organization.mjs';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
const dir=await fs.mkdtemp(path.join(os.tmpdir(),'project-pages-'));
const port=5100+Math.floor(Math.random()*400),base=`http://127.0.0.1:${port}/api`;
const server=spawn(process.execPath,['apps/api/dist/main.js'],{env:{...process.env,PORT:String(port),DATA_DIR:dir,NODE_ENV:'test',BOOTSTRAP_ADMIN_PASSWORD:'admin12345',DATABASE_URL:'',AI_API_KEY:'',OPENAI_API_KEY:'',S3_BUCKET:'',VIRUS_SCAN_COMMAND:''},stdio:['ignore','pipe','pipe']});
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
 const staff=await req(admin,'people',{username:'staff',password:'testPassword123',display_name:'小林',identity:'干事',org_unit:'培训部'});
 const staffToken=(await req('','auth/login',{username:'staff',password:'testPassword123'})).token;
 const project=await req(admin,'projects',{name:'新骨营'}),other=await req(admin,'projects',{name:'其他项目'});
 const event=await req(admin,`projects/${project.id}/events`,{canonical_name:'开营仪式',time_spec:{date:{value:'2026-09-29',certainty:'tentative'},end_date:{value:'2026-09-30'},time_of_day:{start:'12:00',end:'18:00'}}});
 await req(admin,`projects/${other.id}/events`,{canonical_name:'其他活动'});
 const pending=await req(admin,`projects/${project.id}/events`,{canonical_name:'时间未定'});
 const task=await req(admin,'tasks',{project_id:project.id,event_id:event.id,title:'推送',template_key:'post',workspace:{assignee_ids:[staff.id]}});
 const secret=await req(admin,'tasks',{project_id:project.id,event_id:event.id,title:'保密通讯稿',template_key:'news',workspace:{allowed_tags:['仅管理']}});
 const news=await req(admin,'tasks',{project_id:project.id,event_id:event.id,title:'通讯稿',template_key:'news',deadline_spec:{mode:'relative',offset_days:-2}});
 let detail=await req(admin,`tasks/${task.id}`);
 eq(detail.assignee_departments,[]);
 eq((await req(admin,`events/${event.id}`)).assignee_departments,[]);
 await req(admin,`tasks/${task.id}`,{expected_version:detail.version,workspace:{...detail.workspace,components:detail.workspace.components.map(c=>c.type==='text'?{...c,text:'活动推送 https://example.org/post'}:c)}},'PATCH');
 const photo=await req(admin,'tasks',{project_id:project.id,event_id:event.id,title:'活动照片',template_key:'upload'});
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jvX8AAAAASUVORK5CYII=','base64');
 const form=new FormData();form.append('file',new Blob([png]),'photo.png');await req(admin,`tasks/${photo.id}/assets`,form);
 const doc=new FormData();doc.append('file',new Blob(['通讯稿正文']),'news.txt');await req(admin,`tasks/${news.id}/assets`,doc);
 let timeline=await req(staffToken,`projects/${project.id}/timeline`);
 eq(timeline.dated.every(i=>i.project_id===project.id),true);
 eq(timeline.dated.find(i=>i.id===event.id).end_date,'2026-09-30');
 eq(timeline.dated.find(i=>i.id===event.id).start_time,'12:00');
 eq(timeline.dated.find(i=>i.id===task.id).date,'2026-09-29');
 eq(timeline.dated.find(i=>i.id===task.id).certainty,'tentative');
 eq(timeline.dated.find(i=>i.id===task.id).label,task.title);
 eq(timeline.dated.find(i=>i.id===event.id).label,'开营仪式');
 eq(timeline.dated.find(i=>i.id===event.id).project_name,'新骨营');
 const homeCalendar=await req(staffToken,'calendar');
 eq(homeCalendar.dated.find(i=>i.id===event.id).label,'开营仪式');
 eq(homeCalendar.dated.find(i=>i.id===event.id).project_name,'新骨营');
 eq(homeCalendar.dated.find(i=>i.id===task.id).label,task.title);
 eq(timeline.dated.find(i=>i.id===news.id).date,'2026-09-27');
 eq(timeline.people.some(p=>p.id===staff.id),true);
 eq(timeline.dated.some(i=>i.id===secret.id),false);
 eq(timeline.pending.some(i=>i.id===pending.id),true);
 let summary=await req(staffToken,`projects/${project.id}/summary`);
 eq(summary.publications.some(p=>p.id===secret.id),false);
 eq(summary.publications.find(p=>p.id===task.id).texts[0].text,'活动推送 https://example.org/post');
 eq(summary.publications.find(p=>p.id===news.id).files[0].title,'news.txt');
 eq(summary.photos.length,1);eq(summary.photos[0].project_id,project.id);
 await req(staffToken,`projects/${project.id}`,{name:'新骨营第七期',expected_version:1},'PATCH');
 eq((await req(staffToken,`projects/${project.id}/summary`)).project.name,'新骨营第七期');
 await req(staffToken,`projects/${project.id}`,{name:'覆盖',expected_version:1},'PATCH',409);
 const templates=await req(admin,'task-templates');
 eq(templates.filter(t=>['团委','团徽'].includes(t.name)).map(t=>[t.name,t.components[0].type]),[['团徽','check']]);
 const additions=[['前期准备','特殊',['对外联络','立项','保卫处审批','保险','备案','交通','住宿']],['物料','常用',['翻页笔','展板']],['物料','特殊',['团徽','试卷','得分表','稿纸','文具','小游戏','APP','耳机','耳塞','KT板','无人机','饮料','零食','工作餐']],['人员','常用',['搬运人员']],['人员','特殊',['监考人员','小红人','志愿者','受访者','记分员','技术人员','无人机飞手','比赛选手']],['后期','特殊',['答辩','视频','结项']]];
 for(const [category,group,names] of additions){for(const name of names){
   const preset=templates.find(t=>t.name===name&&t.category===category);assert.ok(preset,name);eq(preset.group,group);
   const created=await req(staffToken,'tasks',{project_id:project.id,event_id:pending.id,title:name,template_key:preset.key});const actual=await req(staffToken,`tasks/${created.id}`);
   eq(actual.workspace.category,category);eq(actual.workspace.template_key,preset.key);eq(actual.workspace.components.map(c=>c.type),preset.components.map(c=>c.type));eq(actual.deadline_spec.mode,preset.key==='security'?'previous_workday':'event');
 }}
 for(const name of ['抢答器','举牌','团徽','党徽','证书','课酬单','横幅','礼品','领队'])eq(templates.find(t=>t.name===name).group,'特殊');
 for(const name of ['上传报销材料','推送','通讯稿','上传照片'])eq(templates.find(t=>t.name===name).group,'常用');
 eq(templates.find(t=>t.name==='HDMI和转接头').name,'HDMI和转接头');

 assert.equal(templates.some(t=>t.category==='模板'&&t.name==='空白任务'),false);
 for(const category of ['基本','前期准备','人员','物料','后期']){
   const blank=templates.find(t=>t.category===category&&t.name==='空白任务');assert.ok(blank);
   const created=await req(admin,'tasks',{project_id:project.id,event_id:event.id,title:'自定义'+category,template_key:blank.key});
   const data=await req(admin,`tasks/${created.id}`);eq(data.workspace.category,category);eq(data.workspace.components.length,1);eq(data.workspace.components[0].type,'text');
 }
 const peopleTemplate=templates.find(t=>t.category==='人员'&&t.name==='空白任务');
 const custom=await req(admin,'tasks',{project_id:project.id,event_id:event.id,title:'引导岗位',template_key:peopleTemplate.key,workspace:{assignee_ids:[staff.id]}});
 let customDetail=await req(admin,`tasks/${custom.id}`);eq(customDetail.workspace.components[0].text,'小林');
 await req(admin,`tasks/${custom.id}`,{expected_version:customDetail.version,title:'新的引导岗',workspace:{state:'done'}},'PATCH');
 customDetail=await req(admin,`tasks/${custom.id}`);eq(customDetail.workspace.components[0].state,'done');
 await req(admin,`tasks/${custom.id}`,{expected_version:customDetail.version,workspace:{state:'todo',assignee_ids:[staff.id]}},'PATCH');
 customDetail=await req(admin,`tasks/${custom.id}`);eq(customDetail.workspace.state,'todo');eq(customDetail.workspace.components[0].state,'todo');eq(customDetail.workspace.components[0].text,'小林');
 eq((await req(admin,`events/${event.id}`)).tasks.find(t=>t.id===custom.id).title,'新的引导岗');
 eq((await req(admin,`projects/${project.id}`)).tasks.find(t=>t.id===custom.id).title,'新的引导岗');
 const administrator=await req(admin,'me');
 // Manage DDL through the same HTTP endpoints used by the event dialog.
 const ddlProject=await req(admin,'projects',{name:'未来活动DDL'});
 const ddlDay=new Date(Date.now()+45*86400000).toISOString().slice(0,10);
 const ddlEvent=await req(admin,`projects/${ddlProject.id}/events`,{canonical_name:'未来活动',time_spec:{date:{value:ddlDay,certainty:'confirmed'}}});
 const ddlTask=await req(admin,'tasks',{project_id:ddlProject.id,event_id:ddlEvent.id,title:'通知',template_key:'notice',workspace:{assignee_ids:[staff.id]}});
 const ddlPhoto=await req(admin,'tasks',{project_id:ddlProject.id,event_id:ddlEvent.id,title:'照片',template_key:'upload'});
 const ddlSecret=await req(admin,'tasks',{project_id:ddlProject.id,event_id:ddlEvent.id,title:'保密通知',template_key:'notice',workspace:{allowed_tags:['仅管理']}});
 const ddlPreview=await req(staffToken,`events/${ddlEvent.id}/deadlines?redundancy=100`);
 eq(ddlPreview.rows.some(row=>row.id===ddlPhoto.id),false);
 eq(ddlPreview.rows.some(row=>row.id===ddlSecret.id),false);
 const ddlRow=ddlPreview.rows.find(row=>row.id===ddlTask.id);
 const ddlSaved=await req(staffToken,`events/${ddlEvent.id}/deadlines`,{expected_event_version:ddlPreview.event_version,redundancy:100,items:[{id:ddlTask.id,expected_version:ddlRow.version,date:ddlRow.recommended_date,source:'recommendation'}]},'PATCH');
 eq(ddlSaved.items[0].deadline_spec.source,'recommendation');
 eq((await req(staffToken,`tasks/${ddlTask.id}`)).deadline_spec.date.value,ddlRow.recommended_date);
 eq((await req(staffToken,`projects/${ddlProject.id}/timeline`)).dated.find(row=>row.id===ddlTask.id).date,ddlRow.recommended_date);
 await req(staffToken,`events/${ddlEvent.id}/deadlines`,{expected_event_version:ddlPreview.event_version,items:[null]},'PATCH',400);
 await req(staffToken,`events/${pending.id}/deadlines`,undefined,'GET',409);
 const endedEvent=await req(admin,`projects/${ddlProject.id}/events`,{canonical_name:'早已结束',time_spec:{date:{value:'2020-01-01',certainty:'confirmed'}}});
 await req(staffToken,`events/${endedEvent.id}/deadlines`,undefined,'GET',409);
 await req(admin,`tasks/${custom.id}`,{expected_version:customDetail.version,workspace:{components:customDetail.workspace.components.map(c=>({...c,text:'小林负责引导',assignee_ids:[administrator.id]}))}},'PATCH');
 customDetail=await req(admin,`tasks/${custom.id}`);eq(customDetail.workspace.components[0].text,'小林负责引导 系统管理员');eq(customDetail.workspace.components[0].state,customDetail.workspace.state);
 const previousEvent=await req(admin,`events/${event.id}`);
 const savedAgenda=await req(staffToken,`events/${event.id}/agenda`,{expected_version:previousEvent.version,items:[{title:'开场',start_time_of_day:'09:00',notes:'主持人介绍'},{title:'合影',notes:'全体人员'}]},'PATCH');
 eq(savedAgenda.version,previousEvent.version+1);eq(savedAgenda.items.length,2);eq(savedAgenda.items.every(row=>!!row.id),true);
 let agendaEvent=await req(admin,`events/${event.id}`);eq(agendaEvent.agenda.length,2);
 await req(admin,`events/${event.id}/agenda`,{expected_version:previousEvent.version,items:[]},'PATCH',409);
 const revisedAgenda=await req(admin,`events/${event.id}/agenda`,{expected_version:savedAgenda.version,items:[{...savedAgenda.items[1],title:'集体合影'}]},'PATCH');
 eq(revisedAgenda.version,savedAgenda.version+1);eq(revisedAgenda.items[0].id,savedAgenda.items[1].id);
 agendaEvent=await req(admin,`events/${event.id}`);eq(agendaEvent.agenda.length,1);eq(agendaEvent.agenda[0].title,'集体合影');
 await req(admin,`events/${event.id}/agenda`,{expected_version:agendaEvent.version,items:[{title:'错误时间',start_time_of_day:'25:60'}]},'PATCH',400);
 const otherEvent=await req(admin,`events/${pending.id}`);
 await req(admin,`events/${pending.id}/agenda`,{expected_version:otherEvent.version,items:[agendaEvent.agenda[0]]},'PATCH',400);
 await req(admin,`event/${event.id}`,undefined,'DELETE');
 summary=await req(staffToken,`projects/${project.id}/summary`);
 eq(summary.publications.length,0);eq(summary.photos.length,0);
 timeline=await req(staffToken,`projects/${project.id}/timeline`);eq(timeline.dated.length,0);
 await req(admin,`project/${project.id}`,undefined,'DELETE');
 await req(staffToken,`projects/${project.id}/summary`,undefined,'GET',404);
 await req(staffToken,`projects/${project.id}/timeline`,undefined,'GET',404);
 console.log(`Project pages E2E: ${assertions} assertions passed; isolated data: ${dir}`);
}catch(e){console.error(logs.slice(-4000));throw e;}finally{server.kill();}
