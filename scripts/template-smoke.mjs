import assert from 'node:assert/strict';
const base=process.env.API_BASE_URL || 'http://localhost:3001/api';
let token='';
async function call(route,method='GET',body,headers={}) {
  const h={...headers};if(token)h.Authorization=`Bearer ${token}`;
  if(body)h['Content-Type']='application/json';
  const res=await fetch(`${base}/${route}`,{method,headers:h,body:body?JSON.stringify(body):undefined});
  const raw=await res.text();const data=raw?JSON.parse(raw):null;
  if(!res.ok)throw Error(`${route} ${res.status} ${raw}`);return data;
}
token=(await call('auth/login','POST',{username:'admin',password:process.env.BOOTSTRAP_ADMIN_PASSWORD||'admin12345'})).token;

const template = await call('admin/templates', 'POST', {name:'讲堂模板测试'});
const route = `admin/templates/${template.id}`;
const definition = await call(route, 'PATCH', {
  action:'put_event', expected_version:template.version,
  event:{
    name:'讲座', event_type:'offline_activity', agenda:['开场'],
    tasks:[{title:'海报',template_key:'poster',deadline_mode:'relative',offset_days:-7}]
  }
});
const instance = await call(`organization/templates/${template.id}/instantiate`, 'POST', {
  name:'2026 秋讲堂', expected_version:definition.version
});
const project = await call(`projects/${instance.id}`);
assert.equal(instance.organization_template_id, template.id);
assert.equal(project.events.length, 1);
assert.equal(project.tasks.length, 1);
const event = await call(`events/${project.events[0].id}`);
assert.equal(event.canonical_name, '讲座');
assert.deepEqual(event.agenda.map(item => item.title), ['开场']);
const task = await call(`tasks/${project.tasks[0].id}`);
assert.equal(task.title, '海报');
assert.equal(task.deadline_spec.mode, 'relative');
assert.equal(task.deadline_spec.offset_days, -7);

const rename = {action:'rename', expected_version:definition.version, name:'新名称'};
const updated = await call(route, 'PATCH', rename);
assert.equal(updated.version, definition.version + 1);
await assert.rejects(call(route, 'PATCH', rename), / 409 /);
assert.equal((await call(`projects/${instance.id}`)).name, '2026 秋讲堂');
console.log(JSON.stringify({template:template.id,version:updated.version,project:instance.id}));
