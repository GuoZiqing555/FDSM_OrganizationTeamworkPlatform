import assert from 'node:assert/strict';

const base=process.env.API_BASE_URL || 'http://localhost:3001/api';
async function request(route,token,method='GET',body) {
  return fetch(`${base}/${route}`,{method,headers:{...(token?{Authorization:`Bearer ${token}`} :{}),...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
}
async function data(route,token,method='GET',body) {
  const res=await request(route,token,method,body);
  if(!res.ok) throw new Error(`${route}: ${res.status} ${await res.text()}`);
  return res.json();
}
const admin=(await data('auth/login','', 'POST',{username:'admin',password:process.env.BOOTSTRAP_ADMIN_PASSWORD||'admin12345'})).token;
const suffix=String(Date.now()).slice(-6);
const staff=await data('people',admin,'POST',{username:`notify${suffix}`,password:'test-password-123',display_name:'通知测试执行者',identity:'干事',org_unit:'培训部'});
const staffToken=(await data('auth/login','', 'POST',{username:staff.username,password:'test-password-123'})).token;
const project=await data('projects',admin,'POST',{name:`通知测试项目 ${suffix}`});
const created=await data('tasks',admin,'POST',{project_id:project.id,title:'提交活动材料',template_key:'file'});
assert.equal((await request(`projects/${project.id}`,staffToken)).status,200);
assert.ok((await data('tasks',staffToken)).some(item=>item.id===created.id));
const task=await data(`tasks/${created.id}`,admin,'PATCH',{expected_version:created.version,assignee_account_id:staff.id,reviewer_account_id:(await data('me',admin)).id});
assert.ok((await data('tasks',staffToken)).some(item=>item.id===task.id));
const visibleProjects=await data('projects',staffToken);
assert.ok(visibleProjects.some(item=>item.id===project.id));
assert.equal((await request(`projects/${project.id}`,staffToken)).status,200);
const form=new FormData();form.append('file',new Blob(['项目参考文件'],{type:'text/plain'}),'reference.txt');
const assetResponse=await fetch(`${base}/assets/upload`,{method:'POST',headers:{Authorization:`Bearer ${admin}`},body:form});
assert.equal(assetResponse.status,201);
const asset=await assetResponse.json();
await data(`assets/${asset.asset_id}/relations`,admin,'POST',{type:'project',target_id:project.id});
assert.ok((await data('assets',staffToken)).some(item=>item.id===asset.asset_id));
assert.equal((await request(`assets/${asset.asset_id}`,staffToken)).status,200);
await data(`tasks/${task.id}/transitions`,staffToken,'POST',{to:'in_progress',expected_version:task.version});
const taskForm=new FormData();taskForm.append('file',new Blob(['已完成的任务材料'],{type:'text/plain'}),'delivery.txt');
const taskUploadResponse=await fetch(`${base}/tasks/${task.id}/assets`,{method:'POST',headers:{Authorization:`Bearer ${staffToken}`},body:taskForm});
assert.equal(taskUploadResponse.status,201,taskUploadResponse.ok ? undefined : await taskUploadResponse.text());
const taskUpload=await taskUploadResponse.json();
// Filing the new upload does not grant subsequent edit or relink privileges.
const relink=await request(`assets/${taskUpload.asset_id}/relations`,staffToken,'POST',{type:'project',target_id:project.id});
assert.equal(relink.status,403);
const reviewedTask=await data(`tasks/${task.id}`,admin);
assert.equal(reviewedTask.workflow_state,'in_review');
assert.ok(reviewedTask.assets.some(item=>item.id===taskUpload.asset_id));
let reviewerNotice;
for(let i=0;i<30;i++) {
  reviewerNotice=(await data('notifications',admin)).items.find(item=>item.href===`/tasks/${task.id}`&&item.title.startsWith('待审核'));
  if(reviewerNotice) break;
  await new Promise(resolve=>setTimeout(resolve,500));
}
assert.ok(reviewerNotice,'reviewer notification missing');
const unrelated=await data('projects',admin,'POST',{name:`其他部门项目 ${suffix}`});
assert.ok((await data('projects',staffToken)).some(item=>item.id===unrelated.id));
assert.equal((await request(`projects/${unrelated.id}`,staffToken)).status,200);
assert.equal((await request('people',staffToken)).status,403);
let notice;
for(let i=0;i<30;i++) {
  notice=(await data('notifications',staffToken)).items.find(item=>item.href===`/tasks/${task.id}`);
  if(notice) break;
  await new Promise(resolve=>setTimeout(resolve,500));
}
assert.ok(notice,'assigned task notification missing');
assert.equal(notice.read_at,null);
assert.equal((await request(`notifications/${notice.id}/read`,admin,'PATCH')).status,400);
const read=await data(`notifications/${notice.id}/read`,staffToken,'PATCH');
assert.ok(read.read_at);
assert.ok((await data('notifications',staffToken)).items.find(item=>item.id===notice.id)?.read_at);
await data(`tasks/${task.id}`,admin,'PATCH',{expected_version:reviewedTask.version,assignee_account_id:null});
assert.equal((await request(`projects/${project.id}`,staffToken)).status,200);
assert.ok((await data('tasks',staffToken)).some(item=>item.id===task.id));
assert.equal((await request(`assets/${asset.asset_id}`,staffToken)).status,200);
await data('me/password',staffToken,'PATCH',{current_password:'test-password-123',new_password:'updated-password-456'});
assert.equal((await request('auth/login','', 'POST',{username:staff.username,password:'test-password-123'})).status,401);
assert.ok((await data('auth/login','', 'POST',{username:staff.username,password:'updated-password-456'})).token);
console.log(JSON.stringify({notification_delivered:true,recipient_only:true,read:true,staff_cross_department_access:true,task_upload_review:true,password_changed:true}));
