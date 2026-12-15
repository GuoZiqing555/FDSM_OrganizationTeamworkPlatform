import assert from 'node:assert/strict';

const base=process.env.API_BASE_URL || 'http://127.0.0.1:3002/api';
async function call(route,token,method='GET',body) {
  const response=await fetch(`${base}/${route}`,{method,headers:{...(token?{Authorization:`Bearer ${token}`}:{}) ,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
  if(!response.ok)throw new Error(`${route}: ${response.status} ${await response.text()}`);
  return response.json();
}
const token=(await call('auth/login','', 'POST',{username:'admin',password:process.env.BOOTSTRAP_ADMIN_PASSWORD||'admin12345'})).token;
const source=await call('sources/text',token,'POST',{title:'模糊日期测试',text:'10月下旬观远讲堂，马院长主讲，具体日期待定。'});
const analyzed=await call(`sources/${source.id}/analyze`,token,'POST',{});
const proposal=await call(`proposals/${analyzed.proposal_id}`,token);
const event=proposal.items.find(item=>item.kind==='event.create');
console.log(JSON.stringify({mode:analyzed.analysis_mode,kinds:proposal.items.map(item=>item.kind),event:event?.payload||null}));
assert.ok(event,'模型应提出活动建议');
assert.notEqual(event.payload.time_spec?.date?.certainty,'confirmed');
assert.ok(!event.payload.time_spec?.date?.value,'不能编造精确日期');
