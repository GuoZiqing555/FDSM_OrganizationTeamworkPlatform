import {installTestOrganization} from '../../../scripts/test-organization.mjs';
import {afterAll,beforeAll,expect,it,vi} from 'vitest';
import {createHmac,randomBytes,randomUUID} from 'node:crypto';
import {mkdtemp,realpath,rm,writeFile,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {config} from './config';
import {db,many} from './db';
import {type Actor} from './security';
import {bootstrapAdmin, createAccount, login, resolveActor} from './accounts';

const pluginSend=vi.hoisted(()=>vi.fn());
vi.mock('./extension-transport',async importOriginal=>({
 ...await importOriginal<typeof import('./extension-transport')>(),sendExtension:pluginSend,
}));
const profile=randomUUID(),bindingKey=randomBytes(32).toString('hex');
const mail=vi.hoisted(()=>[] as any[]);
vi.mock('nodemailer',()=>({default:{createTransport:()=>({
 sendMail:async(value:any)=>{mail.push(value);return {accepted:[value.to.address]};},close:()=>{},
})}}));
const original={...config},sent:{route:string;body:any}[]=[];
const secret=randomBytes(24).toString('hex');
let directory:string,admin:Actor,member:Actor,other:Actor;
let channels:typeof import('./notification-channels'),wx:typeof import('./wechat-official'),binding:typeof import('./wechat-notifications');

beforeAll(async()=>{
 directory=await mkdtemp(path.join(tmpdir(),'org-channel-test-'));
 Object.assign(config,{databaseUrl:'',dataDir:directory,bootstrapPassword:randomBytes(20).toString('hex'),jwtSecret:randomBytes(32).toString('hex')});
 const filename=path.join(directory,'channels.json');
 vi.stubEnv('ORG_NOTIFICATION_CONFIGURATION',filename);
 const template={id:'mock_template_01',fields:{thing1:'$kind',time2:'$time'}};
 const account=(kind:number)=>({enabled:true,app_id:'wx'+String(kind).repeat(16),app_secret:randomBytes(16).toString('hex'),
  token:randomBytes(8).toString('hex'),encoding_aes_key:randomBytes(32).toString('base64').slice(0,43),display_name:'测试公众号'});
 await writeFile(filename,JSON.stringify({prefix:'【提醒】',suffix:' · 工作台',public_origin:'https://work.example.test',active_since:new Date(Date.now()-60000).toISOString(),
  channels:{
   wechat_subscription:{...account(1),subscription_url:'https://mp.weixin.qq.com/test',templates:{assignment:template}},
   wechat_service:{...account(2),templates:{event_approaching:template}},
   email:{enabled:true,host:'smtp.example.test',port:465,secure:true,user:'mail',password:'test-password',from:'sender@example.test'},
   ext_pushover:{enabled:true,profile_id:profile,secret,binding_key:bindingKey,name:'Pushover',guide:'填写个人密钥',
    manifest:JSON.parse(await readFile(path.resolve(__dirname,'../../../packages/notification-channels/examples/pushover.json'),'utf8'))},
   webhook:{enabled:true,url:'https://notify.example.test/hooks/tasks',secret},
  },
  routes:{default:['email'],by_kind:{assignment:['wechat_subscription','email'],event_approaching:['wechat_service'],reminder:['ext_pushover','webhook']}},
 }));
 channels=await import('./notification-channels');wx=await import('./wechat-official');binding=await import('./wechat-notifications');
 vi.stubGlobal('fetch',vi.fn(async (target:URL|string,request:RequestInit)=>{
  const url=new URL(target),body=JSON.parse(String(request.body));
  if(url.hostname==='notify.example.test'){
   const headers=new Headers(request.headers),time=headers.get('X-Notice-Timestamp');
   expect(headers.get('X-Notice-Signature')).toBe('sha256='+createHmac('sha256',secret).update(time+'.'+request.body).digest('hex'));
   sent.push({route:'webhook',body});
   return Response.json({accepted:true});
  }
  expect(url.hostname).toBe('api.weixin.qq.com');
  if(url.pathname==='/cgi-bin/stable_token')return Response.json({access_token:'mock-'+body.appid,expires_in:7200});
  if(url.pathname==='/cgi-bin/qrcode/create')return Response.json({ticket:'fake-ticket',scene:body.action_info.scene.scene_str});
  sent.push({route:url.pathname,body});
  return Response.json({errcode:0,msgid:String(2000+sent.length)});
 }));
 await db.init();await bootstrapAdmin();await installTestOrganization(db);
 const as=async(username:string,password:string)=>resolveActor('Bearer '+(await login(username,password)).token);
 admin=await as('admin',config.bootstrapPassword);
 for(const username of ['member','other'])await createAccount(admin,{username,display_name:username,identity:'干事',org_unit:'培训部'});
 member=await as('member','12345');other=await as('other','12345');
},30000);

afterAll(async()=>{
 await db.close();
 Object.assign(config,original);
 vi.unstubAllEnvs();vi.unstubAllGlobals();
 if(directory){
  const [base,used]=await Promise.all([realpath(tmpdir()),realpath(directory)]);
  if(path.dirname(used)===base&&path.basename(used).startsWith('org-channel-test-'))await rm(used,{recursive:true,force:true,maxRetries:5});
 }
});

async function notice(recipient:Actor,kind:string){
 const event=randomUUID(),id=randomUUID();
 await db.query("INSERT INTO outbox_events(id,event_type,payload) VALUES($1,'test','{}')",[event]);
 await db.query(`INSERT INTO notifications(id,recipient_id,source_event_id,kind,title,href) VALUES($1,$2,$3,$4,'内部任务','/notifications')`,[id,recipient.id,event,kind]);
 return id;
}
const wxQuery=(xml:string)=>({timestamp:wx.xmlValue(xml,'TimeStamp'),nonce:wx.xmlValue(xml,'Nonce'),msg_signature:wx.xmlValue(xml,'MsgSignature')});
async function incoming(xml:string){
 const account=wx.officialAccount('wechat_subscription')!,envelope=wx.encryptWechatReply(account,xml);
 return binding.subscriptionEvent(wxQuery(envelope),envelope);
}
const envelope=(content:string)=>`<xml><ToUserName>gh_test</ToUserName><FromUserName>wx_member</FromUserName>${content}</xml>`;

it('requires proof of each destination and routes each notification to its own recipient',async()=>{
 await channels.startChannelBinding(member,'email','member@example.test');
 const code=mail.at(-1).text.match(/\d{6}/)[0];
 await expect(channels.confirmChannelBinding(other,'email',code)).rejects.toThrow('确认码已失效');
 await channels.confirmChannelBinding(member,'email',code);
 await channels.startChannelBinding(other,'webhook','third-party-other');
 await channels.confirmChannelBinding(other,'webhook',sent.at(-1)!.body.code);

 const pair=await binding.beginWechatBinding(member,'wechat_subscription');
 const response=await incoming(envelope(`<MsgType>text</MsgType><Content>${pair.command}</Content>`));
 const reply=wx.decryptEvent(wx.officialAccount('wechat_subscription')!,wxQuery(response),wx.xmlValue(response,'Encrypt'));
 await binding.finishWechatBinding(member,wx.xmlValue(reply,'Content').match(/\d{6}/)![0],'wechat_subscription');
 expect((await binding.wechatStatus(member,'wechat_subscription')).subscriptions[0].authorized).toBe(false);
 const accept=envelope(`<MsgType>event</MsgType><Event>subscribe_msg_popup_event</Event><CreateTime>${Math.floor(Date.now()/1000)}</CreateTime>
  <SubscribeMsgPopupEvent><List><TemplateId>mock_template_01</TemplateId><SubscribeStatusString>accept</SubscribeStatusString></List></SubscribeMsgPopupEvent>`);
 await incoming(accept);await incoming(accept);
 const single=await notice(member,'assignment'),second=await notice(member,'assignment'),third=await notice(other,'reminder');
 await db.query(`INSERT INTO wechat_bindings(account_id,binding_id,app_id,open_id) VALUES($1,$2,$3,'wx_service_other')`,
  [other.id,randomUUID(),wx.officialAccount('wechat_service')!.app_id]);
 const fourth=await notice(other,'event_approaching');
 await channels.processNotificationChannels();
 await channels.processNotificationChannels();
 const receipts=await many<{notification_id:string;channel:string;state:string}>('SELECT notification_id,channel,state FROM notification_channel_deliveries');
 expect(receipts.filter(r=>r.state==='accepted')).toHaveLength(4);
 expect(new Set(receipts.filter(r=>[single,second].includes(r.notification_id)).map(row=>row.channel))).toEqual(new Set(['wechat_subscription','email']));
 expect(receipts.find(r=>r.notification_id===third)?.channel).toBe('webhook');
 expect(receipts.find(r=>r.notification_id===fourth)?.channel).toBe('wechat_service');
 expect(await channels.notificationChannelOverview(wx.officialAccount('wechat_service')!.app_id)).toMatchObject([{notification_id:fourth}]);
 expect(sent.filter(entry=>entry.route==='/cgi-bin/message/subscribe/bizsend').map(entry=>entry.body.touser)).toEqual(['wx_member']);
 expect(sent.find(entry=>entry.route==='/cgi-bin/message/template/send')?.body.touser).toBe('wx_service_other');
 expect(sent.find(entry=>entry.body.type==='notification')?.body.recipient).toBe('third-party-other');
 expect(mail.at(-1).subject).toBe('【提醒】任务负责人变更 · 工作台');
 expect(sent.find(row=>row.body.type==='notification')?.body.title).toBe('【提醒】任务处理提醒 · 工作台');
 expect(sent.find(row=>row.route==='/cgi-bin/message/template/send')?.body.data.thing1.value).toBe('【提醒】活动开始提醒 · 工作台');
 expect(mail.at(-1).to.address).toBe('member@example.test');
 expect((await binding.wechatStatus(member,'wechat_subscription')).subscriptions[0].authorized).toBe(false);
});

it('keeps plugin keys private, verifies the selected profile and only falls back on a definite failure',async()=>{
 const {ExtensionError}=await import('./extension-transport');
 const type='ext_pushover',key='personal-'+randomUUID();
 await expect(channels.startChannelBinding(admin,type,key,randomUUID())).rejects.toThrow('刷新');
 expect(pluginSend).not.toHaveBeenCalled();
 await channels.startChannelBinding(admin,'webhook','third-party-admin');
 await channels.confirmChannelBinding(admin,'webhook',sent.at(-1)!.body.code);
 const status=await channels.personalNotificationChannels(admin);
 expect(status.channels).toContainEqual(expect.objectContaining({channel:type,provider_id:profile,host:'api.pushover.net',recipient_label:'User Key'}));
 const response=await channels.startChannelBinding(admin,type,key,profile);
 expect(response.destination).not.toBe(key);
 const [config,request]=pluginSend.mock.calls[0];
 expect(config.secret).toBe(secret);
 expect(request.recipient).toBe(key);
 expect(request.code).toMatch(/^\d{6}$/);
 expect(JSON.stringify(await many('SELECT * FROM notification_channel_challenges WHERE channel=$1',[type]))).not.toContain(key);
 await expect(channels.startChannelBinding(member,type,key,profile)).rejects.toThrow('一分钟');
 await expect(channels.confirmChannelBinding(admin,type,request.code==='111111'?'222222':'111111')).rejects.toThrow('不正确');
 const bound=await channels.confirmChannelBinding(admin,type,request.code);
 const saved=JSON.stringify(bound);
 expect(saved).toContain(response.destination);
 for(const privateValue of [secret,bindingKey,key,'verification','notification":'])expect(saved).not.toContain(privateValue);
 expect(JSON.stringify(await many('SELECT * FROM notification_channel_bindings WHERE channel=$1',[type]))).not.toContain(key);
 const send=async()=>{
  const id=await notice(admin,'reminder');
  await channels.processNotificationChannels();
  return (await many('SELECT channel,state FROM notification_channel_deliveries WHERE notification_id=$1',[id]))[0];
 };
 expect(await send()).toEqual({channel:type,state:'accepted'});
 expect(pluginSend.mock.calls.at(-1)![1]).toMatchObject({recipient:key,kind:'reminder',title:'【提醒】任务处理提醒 · 工作台'});
 await channels.changeChannelBinding(admin,type,false);
 expect(await send()).toEqual({channel:'webhook',state:'accepted'});
 await channels.changeChannelBinding(admin,type,true);
 pluginSend.mockRejectedValueOnce(new ExtensionError('extension_rejected'));
 expect(await send()).toEqual({channel:'webhook',state:'accepted'});
 pluginSend.mockRejectedValueOnce(new ExtensionError('extension_connection',true));
 expect(await send()).toEqual({channel:type,state:'uncertain'});
 await channels.changeChannelBinding(admin,type,undefined,true);
 expect((await channels.personalNotificationChannels(admin)).channels).toContainEqual(expect.objectContaining({channel:type,binding:null}));
});
