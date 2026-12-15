import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
const base=process.env.API_BASE_URL || 'http://localhost:3001/api';
let token='';
async function call(route,method='GET',body,headers={}) {
  const h={...headers};if(token)h.Authorization=`Bearer ${token}`;
  if(body && !(body instanceof FormData))h['Content-Type']='application/json';
  const res=await fetch(`${base}/${route}`,{method,headers:h,body:body instanceof FormData?body:body?JSON.stringify(body):undefined});
  const raw=await res.text();const data=raw?JSON.parse(raw):null;
  if(!res.ok)throw Error(`${route} ${res.status} ${raw}`);return data;
}
token=(await call('auth/login','POST',{username:'admin',password:process.env.BOOTSTRAP_ADMIN_PASSWORD||'admin12345'})).token;
async function workbook(department) {
  const book=new ExcelJS.Workbook();const sheet=book.addWorksheet('人员');
  sheet.addRow(['姓名','学号','部门','标签']);
  sheet.addRow(['测试甲','20260001',department,'志愿者、摄影']);
  sheet.addRow(['测试乙','20260002','培训部','主持']);
  return Buffer.from(await book.xlsx.writeBuffer());
}
async function importSheet(name,department) {
  const form=new FormData();form.append('file',new Blob([await workbook(department)]),name);
  const result=await call('people/import','POST',form);
  return call(`proposals/${result.proposal_id}`);
}
const profilesBefore = new Set((await call('people/profiles')).map(row => row.id));
const accountsBefore = (await call('people')).map(row => row.id).sort();
const first=await importSheet('人员名单.xlsx','实践部');
assert.equal(first.items.length,2);
assert.ok(first.items.every(x=>x.kind==='person.create'));
for(const item of first.items)await call(`proposals/items/${item.id}/review`,'POST',{decision:'accepted'});
await call(`proposals/${first.id}/execute`,'POST',{}, {'Idempotency-Key':crypto.randomUUID()});
const profiles=await call('people/profiles');
const imported = profiles.filter(row => !profilesBefore.has(row.id));
assert.equal(profiles.length, profilesBefore.size + 2);
assert.deepEqual(imported.map(row => row.display_name).sort(), ['测试甲', '测试乙'].sort());
assert.deepEqual((await call('people')).map(row => row.id).sort(), accountsBefore);
const second=await importSheet('人员名单更新.xlsx','综合办公室');
assert.ok(second.items.every(x=>x.kind==='person.update'));
for(const item of second.items)await call(`proposals/items/${item.id}/review`,'POST',{decision:'accepted'});
await call(`proposals/${second.id}/execute`,'POST',{}, {'Idempotency-Key':crypto.randomUUID()});
const updated=await call(`people/profiles/${imported.find(x=>x.display_name==='测试甲').id}`);
assert.equal(updated.org_unit,'综合办公室');
assert.ok(updated.tags.some(x=>x.name==='摄影'));
console.log(JSON.stringify({people:profiles.length,updated_org:updated.org_unit,tags:updated.tags.map(x=>x.name)}));
