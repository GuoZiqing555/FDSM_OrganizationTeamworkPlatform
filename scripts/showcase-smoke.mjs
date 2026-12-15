import assert from 'node:assert/strict';

const base=process.env.SHOWCASE_API_BASE || 'http://127.0.0.1:3001/api';
const showcasePassword=process.env.SHOWCASE_PASSWORD || 'OrgShow2026!';
const adminPassword=process.env.SHOWCASE_ADMIN_PASSWORD;
if(!adminPassword)throw new Error('缺少 SHOWCASE_ADMIN_PASSWORD');
async function raw(route,token='',method='GET',body){
  return fetch(`${base}/${route}`,{method,headers:{...(token?{Authorization:`Bearer ${token}`}:{}) ,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
}
async function data(route,token=''){
  const response=await raw(route,token);assert.equal(response.status,200,route);return response.json();
}
async function login(username,password){
  const response=await raw('auth/login','','POST',{username,password});assert.equal(response.status,201,username);
  return (await response.json()).token;
}
const tokens={admin:await login('admin',adminPassword),manager:await login('fuzeren',showcasePassword),
  teacher:await login('zhidao',showcasePassword),staff:await login('zhixing',showcasePassword),
  leader:await login('lingdao',showcasePassword)};
for(const [role,token] of Object.entries(tokens))assert.equal((await data('me',token)).role,role);
const allProjects=await data('projects',tokens.admin);
const staffProjects=await data('projects',tokens.staff);
const leaderProjects=await data('projects',tokens.leader);
// The system folder is independent of the two seeded business projects.
const projectNames = rows => rows.filter(item=>!item.system_key).map(item=>item.name).sort();
for (const projects of [allProjects,leaderProjects,staffProjects]) {
  assert.deepEqual(projectNames(projects),['新骨营','观远讲堂'].sort());
}
const lecture=allProjects.find(item=>item.name==='观远讲堂');assert.ok(lecture);
assert.equal((await raw(`projects/${lecture.id}`,tokens.staff)).status,200);
assert.equal((await raw(`projects/${lecture.id}`,tokens.leader)).status,200);
assert.equal((await raw('projects',tokens.leader,'POST',{name:'越权'})).status,403);
assert.equal((await raw('admin/audit',tokens.leader)).status,403);
const tasks=await data('tasks',tokens.staff);
assert.equal(tasks.filter(item=>item.project_name==='新骨营').length,3);
assert.equal(tasks.filter(item=>item.project_name==='观远讲堂').length,2);
const teacherTask=tasks.find(item=>item.title==='确定主题讨论方案');
const managerTask=tasks.find(item=>item.title==='整理现场执行清单');
assert.equal(teacherTask?.workflow_state,'in_review');
assert.equal(managerTask?.workflow_state,'in_review');
const teacherDetail=await data(`tasks/${teacherTask.id}`,tokens.teacher);
const managerDetail=await data(`tasks/${managerTask.id}`,tokens.manager);
const teacherActor=await data('me',tokens.teacher);
for (const reviewer_account_id of [teacherActor.id, null]) {
  assert.equal((await raw(`tasks/${managerTask.id}`,tokens.teacher,'PATCH',
    {expected_version:managerDetail.version,reviewer_account_id})).status,403);
}
assert.equal((await data(`tasks/${managerTask.id}`,tokens.manager)).reviewer_account_id,managerDetail.reviewer_account_id);
assert.equal((await raw(`tasks/${teacherTask.id}/transitions`,tokens.manager,'POST',
  {to:'done',expected_version:teacherDetail.version})).status,403);
assert.equal((await raw(`tasks/${managerTask.id}/transitions`,tokens.teacher,'POST',
  {to:'done',expected_version:managerDetail.version})).status,403);
const asset=managerDetail.assets[0];assert.ok(asset);
const assetDetail=await data(`assets/${asset.id}`,tokens.manager);
assert.equal((await raw(`assets/${asset.id}/versions/${assetDetail.versions[0].id}/review`,tokens.teacher,'POST',
  {decision:'approved'})).status,403);
const proposals=await data('proposals',tokens.teacher);
const pending=proposals.find(item=>item.pending_count>0 && item.title.includes('秋季讲座待确认记录'));
assert.ok(pending);
assert.ok(!(await data('proposals',tokens.manager)).some(item=>item.id===pending.id));
assert.equal((await raw(`proposals/${pending.id}`,tokens.manager)).status,404);
assert.deepEqual(await data('proposals',tokens.leader),[]);
const calendar=await data('calendar',tokens.leader);
const staffCalendar=await data('calendar',tokens.staff);
assert.ok(calendar.dated.some(item=>item.label.includes('观远讲堂')));
const camp=allProjects.find(row=>row.name==='新骨营');
const [campEvent]=(await data(`projects/${camp.id}`,tokens.leader)).events;
assert.ok(calendar.pending.some(item=>item.id===campEvent.id));
assert.ok(staffCalendar.dated.some(item=>item.label.includes('观远讲堂')));
assert.ok(staffCalendar.pending.some(item=>item.id===campEvent.id));
const lectureTemplate=(await data('organization/templates',tokens.admin)).find(row=>row.name==='专题讲座项目模板');
assert.deepEqual(lectureTemplate.events.map(event=>event.name),['专题讲座']);
const profiles=await data('people/profiles',tokens.manager);
for(const name of ['林同学','陈同学','赵同学']) assert.equal(profiles.filter(row=>row.display_name===name).length,1);
if(process.env.SHOWCASE_WEB_BASE){
  const response=await fetch(`${process.env.SHOWCASE_WEB_BASE}/login`);assert.equal(response.status,200);
}
console.log(JSON.stringify({accounts:5,projects:allProjects.length,staff_projects:staffProjects.length,
  staff_tasks:tasks.length,pending_proposals:proposals.filter(item=>item.pending_count>0).length,
  scoped_reviews:true,leader_read_only:true}));
