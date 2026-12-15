import {sampleMinutes} from './sample-minutes.mjs';
import {fixtureAccount,fixture} from './test-organization.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const base=process.env.SHOWCASE_API_BASE || 'http://127.0.0.1:3001/api';
const adminPassword=process.env.SHOWCASE_ADMIN_PASSWORD;
const accountPassword=process.env.SHOWCASE_PASSWORD || 'OrgShow2026!';
if(!adminPassword)throw new Error('请设置 SHOWCASE_ADMIN_PASSWORD 为当前管理员密码');
if(accountPassword.length<10)throw new Error('SHOWCASE_PASSWORD 至少 10 位');

async function call(route,method='GET',body,token='',extra={}){
  const headers={...extra,...(token?{Authorization:`Bearer ${token}`}:{})};
  let payload=body;
  if(body&&!(body instanceof FormData)){headers['Content-Type']='application/json';payload=JSON.stringify(body);}
  const response=await fetch(`${base}/${route}`,{method,headers,body:payload});
  const raw=await response.text();let data;
  try{data=raw?JSON.parse(raw):null;}catch{data=raw;}
  if(!response.ok)throw new Error(`${method} ${route}: ${response.status} ${JSON.stringify(data)}`);
  return data;
}
const admin=(await call('auth/login','POST',{username:'admin',password:adminPassword})).token;
const structure=await call('admin/semester-structure','GET',undefined,admin);
if(!structure.departments.length&&structure.positions.length===2&&!structure.configured)
  await call('admin/semester-structure','PATCH',{...structure,...fixture},admin);
const people=await call('people','GET',undefined,admin);
const accounts=[
  {username:'fuzeren',display_name:'陈老师',...fixtureAccount('manager','培训部')},
  {username:'zhidao',display_name:'李老师',...fixtureAccount('teacher')},
  {username:'zhixing',display_name:'小林',...fixtureAccount('staff','实践部')},
  {username:'lingdao',display_name:'周主任',...fixtureAccount('leader')},
];
for(const account of accounts)if(!people.some(person=>person.username===account.username))
  await call('people','POST',{...account,password:accountPassword},admin);
const allPeople=await call('people','GET',undefined,admin);
const person=username=>{const item=allPeople.find(row=>row.username===username);assert.ok(item,username);return item;};
const manager=person('fuzeren'),teacher=person('zhidao'),staff=person('zhixing');
const staffToken=(await call('auth/login','POST',{username:'zhixing',password:accountPassword})).token;

let projects=await call('projects','GET',undefined,admin);
let camp=projects.find(project=>project.name==='新骨营');
if(!camp){
  const bytes=await sampleMinutes();
  const form=new FormData();
  form.append('file',new Blob([bytes],{type:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'}),'示例活动纪要.docx');
  const source=await call('sources/file','POST',form,admin);
  const analyzed=await call(`sources/${source.id}/analyze`,'POST',{},admin);
  const proposal=await call(`proposals/${analyzed.proposal_id}`,'GET',undefined,admin);
  assert.equal(proposal.items.length,12,'示例场记未生成预期的 12 条建议');
  await call(`proposals/${proposal.id}/batch-review`,'POST',{item_ids:proposal.items.map(item=>item.id),decision:'accepted'},admin);
  await call(`proposals/${proposal.id}/execute`,'POST',{},admin,{'Idempotency-Key':randomUUID()});
  projects=await call('projects','GET',undefined,admin);
  camp=projects.find(project=>project.name==='新骨营');
}
assert.ok(camp);
let campDetail=await call(`projects/${camp.id}`,'GET',undefined,admin);
const campEvent=campDetail.events[0];assert.ok(campEvent,'新骨营活动缺失');
const game=campDetail.tasks.find(task=>task.title==='确定游戏方案');assert.ok(game);
let gameDetail=await call(`tasks/${game.id}`,'GET',undefined,admin);
if(gameDetail.assignee_account_id!==staff.id||gameDetail.reviewer_account_id!==manager.id){
  await call(`tasks/${game.id}`,'PATCH',{expected_version:gameDetail.version,assignee_account_id:staff.id,reviewer_account_id:manager.id,
    deadline_spec:{mode:'relative',anchor:'event.start',offset_days:-7,locked:false}},admin);
  gameDetail=await call(`tasks/${game.id}`,'GET',undefined,admin);
}
if(gameDetail.workflow_state==='todo')await call(`tasks/${game.id}/transitions`,'POST',{expected_version:gameDetail.version,to:'in_progress',comment:'方案起草中'},staffToken);
const discussion=campDetail.tasks.find(task=>task.title==='确定主题讨论方案');assert.ok(discussion);
let discussionDetail=await call(`tasks/${discussion.id}`,'GET',undefined,admin);
if(discussionDetail.assignee_account_id!==staff.id||discussionDetail.reviewer_account_id!==teacher.id){
  await call(`tasks/${discussion.id}`,'PATCH',{expected_version:discussionDetail.version,assignee_account_id:staff.id,reviewer_account_id:teacher.id},admin);
  discussionDetail=await call(`tasks/${discussion.id}`,'GET',undefined,admin);
}
if(discussionDetail.workflow_state==='todo'){
  const started=await call(`tasks/${discussion.id}/transitions`,'POST',{expected_version:discussionDetail.version,to:'in_progress'},staffToken);
  await call(`tasks/${discussion.id}/transitions`,'POST',{expected_version:started.version,to:'in_review',comment:'请指导老师审核讨论提纲'},staffToken);
}
let checklist=campDetail.tasks.find(task=>task.title==='整理现场执行清单');
if(!checklist)checklist=await call('tasks','POST',{project_id:camp.id,event_id:campEvent.id,title:'整理现场执行清单',template_key:'file',
  assignee_account_id:staff.id,deadline_spec:{mode:'relative',anchor:'event.start',offset_days:-3,locked:false}},admin);
let checklistDetail=await call(`tasks/${checklist.id}`,'GET',undefined,admin);
if(checklistDetail.reviewer_account_id!==manager.id){
  await call(`tasks/${checklist.id}`,'PATCH',{expected_version:checklistDetail.version,reviewer_account_id:manager.id},admin);
  checklistDetail=await call(`tasks/${checklist.id}`,'GET',undefined,admin);
}
if(checklistDetail.workflow_state==='todo'){
  await call(`tasks/${checklist.id}/transitions`,'POST',{expected_version:checklistDetail.version,to:'in_progress'},staffToken);
  checklistDetail=await call(`tasks/${checklist.id}`,'GET',undefined,admin);
}
if(!checklistDetail.assets.length){
  const form=new FormData();form.append('file',new Blob(['新骨营现场执行清单\n1. 确认场地与设备\n2. 完成志愿者分工\n3. 提交主持词终稿\n'],{type:'text/plain'}),'新骨营现场执行清单.txt');
  await call(`tasks/${checklist.id}/assets`,'POST',form,staffToken);
}

projects=await call('projects','GET',undefined,admin);
let lecture=projects.find(project=>project.name==='观远讲堂');
if(!lecture)lecture=await call('projects','POST',{name:'观远讲堂',owner_org_unit:'组织部',
  summary:'组织专题讲座，管理主讲、场地、宣传与现场执行。'},admin);
const lectureDetail=await call(`projects/${lecture.id}`,'GET',undefined,admin);
if(!lectureDetail.events.length){
  const event=await call(`projects/${lecture.id}/events`,'POST',{canonical_name:'观远讲堂 · 秋季专题讲座',event_type:'lecture',
    status:'planning',readiness:'partial',time_spec:{date:{value:'2026-10-28',certainty:'confirmed'},
      time_of_day:{start:'14:00',certainty:'confirmed'},timezone:'Asia/Shanghai'},
    location_spec:{value:'学生活动中心 201',certainty:'confirmed'}},admin);
  await call(`events/${event.id}/agenda-items`,'POST',{sequence:1,title:'主讲人开场',start_time_of_day:'14:00',duration_min:15},admin);
  await call(`events/${event.id}/agenda-items`,'POST',{sequence:2,title:'主题分享与交流',duration_min:75},admin);
  await call(`events/${event.id}/staffing-slots`,'POST',{role_key:'host',display_name:'主持人',required_count:1},admin);
  await call('tasks','POST',{project_id:lecture.id,event_id:event.id,title:'确认讲座海报终稿',assignee_account_id:manager.id,
    deadline_spec:{mode:'absolute',date:{value:'2026-10-21',certainty:'confirmed'}}},admin);
  await call('tasks','POST',{project_id:lecture.id,event_id:event.id,title:'审核活动流程与主持词',assignee_account_id:teacher.id,
    deadline_spec:{mode:'absolute',date:{value:'2026-10-24',certainty:'confirmed'}}},admin);
}

const proposals=await call('proposals','GET',undefined,admin);
if(!proposals.some(item=>item.title.includes('秋季讲座待确认记录'))){
  const source=await call('sources/text','POST',{title:'秋季讲座待确认记录',text:'10月下旬心理健康讲座，马院长主讲，具体日期待定。'},admin);
  const analyzed=await call(`sources/${source.id}/analyze`,'POST',{},admin);
  const proposal=await call(`proposals/${analyzed.proposal_id}`,'GET',undefined,admin);
  assert.ok(proposal.items.some(item=>item.review_status==='pending'));
}
const templates=await call('organization/templates','GET',undefined,admin);
const templateName='专题讲座项目模板';
const lectureTemplate=templates.find(row=>row.name===templateName)
  ?? await call('admin/templates','POST',{name:templateName},admin);
if(!lectureTemplate.events.length){
  await call(`admin/templates/${lectureTemplate.id}`,'PATCH',{
    expected_version:lectureTemplate.version,action:'put_event',
    event:{name:'专题讲座',event_type:'offline_activity',agenda:['开场介绍','主题分享'],
      tasks:[{title:'完成宣传海报',template_key:'poster',deadline_mode:'relative',offset_days:-7},
        {title:'主持人',template_key:'person-5'}]},
  },admin);
}
const profiles=await call('people/profiles','GET',undefined,admin);
for(const profile of [
  {display_name:'林同学',student_no:'20260001',org_unit:'实践部',tags:['志愿者','摄影']},
  {display_name:'陈同学',student_no:'20260002',org_unit:'组织部',tags:['主持','宣传']},
  {display_name:'赵同学',student_no:'20260003',org_unit:'培训部',tags:['活动策划']},
])if(!profiles.some(item=>item.display_name===profile.display_name))await call('people/profiles','POST',profile,admin);
await new Promise(resolve=>setTimeout(resolve,1500));
console.log(JSON.stringify({url:base.replace(/\/api$/,''),accounts:5,projects:(await call('projects','GET',undefined,admin)).length,
  staff_tasks:(await call('tasks','GET',undefined,staffToken)).length,pending_proposals:(await call('proposals','GET',undefined,admin)).filter(item=>item.pending_count>0).length}));
