import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import wire from '../packages/notification-channels/wechat-wire.cjs';

// No live provider calls. Exercise the real gateway and two isolated organization APIs.
export async function checkSharedWechat({request,eventually,org,origin,token,password,server}){
 const other=await request(origin,'/api/organizations',{method:'POST',token,body:{
  name:'第二个组织',path_prefix:'art',quota_mib:16,max_upload_mib:8,
 }});
 const path=o=>'/api/organizations/'+o.id;
 await eventually(async()=>(await request(origin,path(other),{token})).phase==='running','第二个组织未启动');
 await request(other.url,'/api/auth/activate',{method:'POST',status:201,body:{code:other.activation_code,password}});
 const login=async o=>(await request(o.url,'/api/auth/login',{method:'POST',status:201,body:{username:'admin',password}})).token;
 const firstToken=await login(org);
 let secondToken=await login(other);
 const config=o=>request(origin,path(o)+'/notification-channels',{token});
 const endpoint='/api/notification-profiles';
 const save=(o,revision,service,status=200)=>request(origin,path(o)+'/notification-channels',{token,method:'PATCH',status,
  body:{revision,selections:[service],events:['assignment']}});
 const account={app_id:'wx0123456789abcdef',display_name:'测试号',app_secret:randomBytes(18).toString('hex'),
  token:randomBytes(14).toString('hex'),encoding_aes_key:randomBytes(32).toString('base64').slice(0,43),
  template:{id:'mock_template_01',fields:{thing1:'$organization',thing2:'$kind'}}};
 const body={type:'wechat_service',name:'共享服务号',config:account};
 const {id,version}=await request(origin,endpoint,{token,method:'POST',body});
 const service={id,version};
 const mail={type:'email',name:'测试邮件',config:{host:'smtp.example.org',from:'team@example.org',user:'team',password:randomBytes(12).toString('hex')}};
 const inbox=await request(origin,endpoint,{token,method:'POST',body:mail});
 const editMail=endpoint+'/'+inbox.id;
 const revision=await request(origin,editMail,{token,method:'PATCH',body:{type:'email',name:'活动组邮箱',version:1,config:{name:'活动组'}}});
 assert.equal(revision.version,2);
 const email=(await request(origin,endpoint,{token})).profiles.find(p=>p.id===inbox.id);
 assert.equal(email.config.has_password,true);
 assert.ok(!JSON.stringify(email).includes(mail.config.password));
 await request(origin,editMail+'?version=1',{token,method:'DELETE',status:409});
 await request(origin,editMail+'?version=2',{token,method:'DELETE'});
 assert.ok(!(await config(org)).profiles.some(p=>p.id===inbox.id));
 const sub=await request(origin,endpoint,{token,method:'POST',body:{type:'wechat_subscription',name:'订阅测试',
  config:{...account,app_id:'wx1123456789abcdef',subscription_url:'https://example.org/subscribe'}}});
 await save(org,(await config(org)).revision,sub);
 await save(other,(await config(other)).revision,sub,409);
 const first=await save(org,(await config(org)).revision,service);
 await request(origin,endpoint+'/'+sub.id+'?version=1',{token,method:'DELETE'});
 const options=await config(other);
 assert.equal(options.profiles.find(p=>p.id===id).organizations.length,1);
 await request(origin,endpoint,{token,method:'POST',body,status:409});
 const second=await save(other,options.revision,service);
 const profile=(await request(origin,endpoint,{token})).profiles.find(p=>p.id===id);
 assert.equal(profile.organizations.length,2);
 assert.equal(profile.config.has_app_secret,true);
 for(const key of ['app_secret','token','encoding_aes_key'])assert.ok(!JSON.stringify([options,profile,first]).includes(account[key]));
 assert.notEqual((await config(org)).public_origin,(await config(other)).public_origin);
 await request(origin,endpoint+'/'+id+'?version='+version,{token,method:'DELETE',status:409});
 const url='http://127.0.0.1:'+server.gateway_port+'/api/wechat/shared/'+account.app_id;
 const params=xml=>({timestamp:wire.xmlValue(xml,'TimeStamp'),nonce:wire.xmlValue(xml,'Nonce'),msg_signature:wire.xmlValue(xml,'MsgSignature')});
 async function send(message){
  const xml='<xml><ToUserName>gh_test</ToUserName><FromUserName>wx_same_member</FromUserName>'+message+'</xml>';
  const body=wire.encryptWechatReply(account,xml);
  const result=await fetch(url+'?'+new URLSearchParams(params(body)),{method:'POST',body});
  assert.equal(result.status,200);
  return result.text();
 }
 assert.equal((await fetch(url,{method:'POST',body:'invalid'})).status,403);
 const route='/api/me/notification-channels/wechat_service';
 const act=(o,operation='',body,method=body?'POST':'GET',status=method==='POST'?201:200)=>request(o.url,route+operation,
  {token:o===org?firstToken:secondToken,method,status,body});
 const pair=async o=>(await act(o,'/verification',{method:'command'})).command;
 const [a,b]=await Promise.all([pair(org),pair(other)]);
 assert.notEqual(a,b);
 const code=async command=>{
  const reply=await send('<MsgType>text</MsgType><Content>'+command+'</Content>');
  const xml=wire.decryptEvent(account,params(reply),wire.xmlValue(reply,'Encrypt'));
  return wire.xmlValue(xml,'Content').match(/绑定确认码：(\d{6})/)[1];
 };
 const firstCode=await code(a);
 assert.equal((await act(other)).pairing.scanned,false);
 await act(other,'/confirm',{code:firstCode},'POST',400);
 await act(org,'/confirm',{code:firstCode});
 await act(other,'/confirm',{code:await code(b)});
 assert.equal((await act(other)).binding.enabled,true);
 await act(org,'',{enabled:false},'PATCH');
 assert.equal((await act(other)).binding.enabled,true);
 await send('<MsgType>event</MsgType><Event>unsubscribe</Event>');
 await eventually(async()=>!(await act(org)).binding.subscribed&&!(await act(other)).binding.subscribed,'取消关注未同步');
 await send('<MsgType>event</MsgType><Event>subscribe</Event>');
 await eventually(async()=>(await act(org)).binding.subscribed&&(await act(other)).binding.subscribed,'重新关注未同步');
 assert.equal((await act(org)).binding.enabled,false);
 await act(org,'',undefined,'DELETE');
 assert.equal((await act(org)).binding,null);
 assert.equal((await act(other)).binding.enabled,true);
 await request(origin,endpoint+'/'+id,{token,method:'PATCH',body:{type:body.type,name:body.name,version,config:{display_name:'新名称'}}});
 assert.equal((await act(other)).display_name,'新名称');
 await save(other,second.revision,service,409);
 const lifecycle=action=>request(origin,path(other)+'/lifecycle',{token,method:'POST',body:{action}});
 await lifecycle('stop');
 await send('<MsgType>event</MsgType><Event>unsubscribe</Event>');
 await lifecycle('start');
 await eventually(async()=>(await request(origin,path(other),{token})).phase==='running','离线组织启动失败');
 secondToken=await login(other);
 await eventually(async()=>!(await act(other)).binding.subscribed,'组织离线期间的取关未补送');
 const overview=await request(other.url,'/api/admin/notification-deliveries',{token:secondToken});
 assert.ok(Array.isArray(overview));
 console.log('共享服务号、同微信双组织绑定、回调隔离、独立暂停解绑与共享配置版本检查通过');
}
