import {fixtureAccount} from './test-organization.mjs';
import assert from 'node:assert/strict';
const base=process.env.API_BASE_URL || 'http://localhost:3001/api';
const password=process.env.BOOTSTRAP_ADMIN_PASSWORD || 'admin12345';
async function raw(route,token,method='GET',body) {
  return fetch(`${base}/${route}`,{method,headers:{...(token?{Authorization:`Bearer ${token}`} :{}),...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
}
async function login(username,pass) {const res=await raw('auth/login','', 'POST',{username,password:pass});assert.equal(res.status,201);return (await res.json()).token;}
const admin=await login('admin',password);
const suffix=String(Date.now()).slice(-6);
for(const role of ['leader','staff']) {
  const res=await raw('people',admin,'POST',{username:`${role}${suffix}`,password:'test-password-123',display_name:`测试${role}`,...fixtureAccount(role)});
  assert.equal(res.status,201);
}
const leader=await login(`leader${suffix}`,'test-password-123');
const staff=await login(`staff${suffix}`,'test-password-123');
assert.equal((await raw('projects',leader)).status,200);
assert.equal((await raw('calendar',leader)).status,200);
assert.deepEqual(await (await raw('proposals',leader)).json(),[]);
assert.equal((await raw('people/profiles',leader)).status,403);
assert.equal((await raw('projects',leader,'POST',{name:'越权项目'})).status,403);
assert.equal((await raw('projects',staff,'POST',{name:'成员协作项目'})).status,201);
const proposals=await (await raw('proposals',admin)).json();
assert.equal((await raw(`sources/${proposals[0].source_id}`,staff)).status,404);
const form = new FormData();
form.append('file', new Blob(['内部资料'], {type:'text/plain'}), `permission-${suffix}.txt`);
const upload = await fetch(`${base}/assets/upload`, {
  method:'POST', headers:{Authorization:`Bearer ${admin}`}, body:form
});
assert.equal(upload.status, 201);
const assetId = (await upload.json()).asset_id;
const route = `assets/${assetId}`;
assert.equal((await raw(route,leader)).status, 200);
const restricted = {mode:'restricted',minimum:'admin'};
const policy = await raw(`${route}/permissions`,admin,'PATCH',{view_policy:restricted,edit_policy:restricted});
assert.equal(policy.status, 200);
assert.equal((await raw(route,admin)).status, 200);
assert.equal((await raw(route,leader)).status, 404);
assert.ok(!(await (await raw('assets',leader)).json()).some(asset => asset.id === assetId));
const attempted=await raw('sources/text',staff,'POST',{title:'越权日期输入',text:'新骨营那次线下活动定在10月18日13:30。'});
assert.equal(attempted.status,201);
const ownSource=await attempted.json();
const analyzed=await raw(`sources/${ownSource.id}/analyze`,staff,'POST',{});
assert.equal(analyzed.status,201);
const ownProposal=await (await raw(`proposals/${(await analyzed.json()).proposal_id}`,staff)).json();
assert.ok(ownProposal.items.some(item=>item.kind==='event.update')); // Cross-department collaboration is allowed; review still controls execution.
console.log(JSON.stringify({leader_project_read:true,leader_write_denied:true,staff_source_denied:true,restricted_asset_hidden:true,staff_cross_department_context:true}));
