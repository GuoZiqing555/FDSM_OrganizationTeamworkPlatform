import {installTestOrganization} from '../../../scripts/test-organization.mjs';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {mkdtemp,rm,realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {config} from './config';
import {db,one} from './db';
import {type Actor} from './security';
import {bootstrapAdmin, createAccount, login, resolveActor} from './accounts';
import {decryptEvent,encryptWechatReply,officialAccount,xmlValue} from './wechat-official';
import {beginWechatBinding,finishWechatBinding,updateWechatBinding,subscriptionEvent,subscriptionHandshake,sharedWechatEvent} from './wechat-notifications';
import {notificationChannelOverview,processNotificationChannels} from './notification-channels';
const channels=vi.hoisted(()=>({config:null as any}));
vi.mock('./notification-config',async original=>({...await original<typeof import('./notification-config')>(),notificationConfig:()=>channels.config}));
import {processOutbox,processScheduledNotifications} from './outbox';
import {reminderSettings,saveReminderSettings} from './reminder-settings';
import {createEvent,createTask,createWorkspaceProject,personalTasks,updateTask} from './work';
import {currentSemester} from './semesters';

const original={...config};
const appId='wx'+randomBytes(8).toString('hex');
const callbackToken=randomBytes(12).toString('hex');
const messageId='1234567890123456789';
const date=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
let directory:string,admin:Actor,staff:Actor,scene='';
const delivered:any[]=[];
const template={id:'template_example',fields:{keyword1:'$kind',keyword2:'$time'}};

beforeAll(async()=>{
 directory=await mkdtemp(path.join(tmpdir(),'wechat-workspace-test-'));
 Object.assign(config,{databaseUrl:'',dataDir:directory,bootstrapPassword:randomBytes(20).toString('hex'),jwtSecret:randomBytes(32).toString('hex')});
 channels.config={active_since:new Date(0).toISOString(),public_origin:'https://workspace.example.test',routes:{default:['wechat_service'],by_kind:{}},channels:{wechat_service:{enabled:true,shared_scope:'0123456789ab',app_id:appId,app_secret:randomBytes(16).toString('hex'),
  token:callbackToken,encoding_aes_key:randomBytes(32).toString('base64').slice(0,43),public_origin:'https://workspace.example.test',
  templates:{assignment:template,event_approaching:template}}}};
 vi.stubGlobal('fetch',vi.fn(async (input:URL,request:RequestInit)=>{
  const body=JSON.parse(String(request.body));
  expect(input.origin).toBe('https://api.weixin.qq.com');
  if(input.pathname==='/cgi-bin/stable_token')return Response.json({access_token:'fake-token',expires_in:7200});
  expect(input.searchParams.get('access_token')).toBe('fake-token');
  if(input.pathname==='/cgi-bin/qrcode/create'){
   scene=body.action_info.scene.scene_str;
   return Response.json({ticket:'fake-qr-ticket'});
  }
  expect(input.pathname).toBe('/cgi-bin/message/template/send');
  delivered.push(body);
  return new Response('{"errcode":0,"msgid":'+messageId+'}');
 }));
 await db.init();await bootstrapAdmin();await installTestOrganization(db);
 const signIn=async (name:string,password:string)=>resolveActor('Bearer '+(await login(name,password)).token);
 admin=await signIn('admin',config.bootstrapPassword);
 await createAccount(admin,{username:'test-responsible',display_name:'测试同学',identity:'干事',org_unit:'培训部'});
 staff=await signIn('test-responsible','12345');
},30000);

afterAll(async()=>{
 await db.close();
 Object.assign(config,original);
 vi.unstubAllEnvs();vi.unstubAllGlobals();
 if(directory){
  const [parent,folder]=await Promise.all([realpath(tmpdir()),realpath(directory)]);
  if(path.dirname(folder)===parent&&path.basename(folder).startsWith('wechat-workspace-test-'))await rm(folder,{recursive:true,force:true,maxRetries:5});
 }
});

describe('WeChat reminders and personal tasks',()=>{
 it('verifies subscription callback signatures',async()=>{
  const account=officialAccount('wechat_service')!;
  channels.config.channels.wechat_subscription={...account,app_id:'wx0123456789abcdef',shared_scope:undefined};
  const timestamp=String(Math.floor(Date.now()/1000)),nonce='test';
  const signature=createHash('sha1').update([callbackToken,timestamp,nonce].sort().join('')).digest('hex');
  expect(subscriptionHandshake({timestamp,nonce,signature,echostr:'123'})).toBe('123');
  expect(()=>subscriptionHandshake({timestamp,nonce,signature:'wrong',echostr:'123'})).toThrow('公众号签名无效');
  const signed=encryptWechatReply(officialAccount('wechat_subscription')!,'<xml><MsgType>event</MsgType></xml>');
  const query={timestamp:xmlValue(signed,'TimeStamp'),nonce:xmlValue(signed,'Nonce'),msg_signature:'incorrect'};
  await expect(subscriptionEvent(query,signed)).rejects.toThrow('公众号签名无效');
  delete channels.config.channels.wechat_subscription;
 });
 it('pairs with the shared service and queues only elected recipients',async()=>{
  const pair=await beginWechatBinding(staff,'wechat_service');
  expect(pair.image).toContain('fake-qr-ticket');
  const pairing={app:appId,type:'pair',openId:'openid_member',officialId:'gh_test',scene,messageId:'',delivered:false};
  expect(await sharedWechatEvent({...pairing,app:'another'})).toEqual({ignored:true});
  const reply=(await sharedWechatEvent(pairing)).reply!;
  const response=decryptEvent(officialAccount('wechat_service')!,{timestamp:xmlValue(reply,'TimeStamp'),nonce:xmlValue(reply,'Nonce'),msg_signature:xmlValue(reply,'MsgSignature')},xmlValue(reply,'Encrypt'));
  const code=xmlValue(response,'Content').match(/\d{6}/)?.[0];
  expect(code).toHaveLength(6);
  await expect(finishWechatBinding(admin,code,'wechat_service')).rejects.toThrow('请重新生成二维码');
  expect((await finishWechatBinding(staff,code,'wechat_service')).binding).toMatchObject({enabled:true,subscribed:true});

  const project=await createWorkspaceProject(admin,{name:'微信测试活动',...currentSemester()});
  const event=await createEvent(admin,{project_id:project.id,canonical_name:'微信测试环节',time_spec:{date:{value:date,certainty:'confirmed'}}});
  const task=await createTask(admin,{title:'仅在工作台显示的任务',project_id:project.id,event_id:event.id,assignee_account_id:staff.id});
  expect((await personalTasks(staff)).handling.map(row=>row.id)).toContain(task.id);
  expect((await personalTasks(admin)).handling.map(row=>row.id)).not.toContain(task.id);
  await processOutbox();await processNotificationChannels();
  expect(delivered).toHaveLength(1);
  expect(delivered[0]).toMatchObject({touser:'openid_member',template_id:template.id,url:'https://workspace.example.test/tasks/'+task.id});
  expect(JSON.stringify(delivered[0])).not.toContain(task.title);
  const delivery=await one<any>('SELECT message_id FROM notification_channel_deliveries WHERE message_id IS NOT NULL');
  expect(delivery.message_id).toBe(messageId);
  expect(await sharedWechatEvent({...pairing,type:'receipt',messageId,delivered:true})).toEqual({matched:true});
  expect((await notificationChannelOverview())[0].state).toBe('delivered');

  await updateWechatBinding(staff,false,'wechat_service');
  await updateTask(admin,task.id,{expected_version:task.version,assignee_account_id:null,workspace:{assignee_ids:[]}});
  expect((await personalTasks(staff)).handling.map(row=>row.id)).not.toContain(task.id);
  await processOutbox();await processNotificationChannels();
  expect(delivered).toHaveLength(1);
  expect(await one("SELECT id FROM notifications WHERE recipient_id=$1 AND kind='assignment' AND title LIKE '取消负责%'",[staff.id])).toBeTruthy();
 },30000);

 it('turns off individual scheduled reminders without revoking the underlying task',async()=>{
  await expect(reminderSettings(staff)).rejects.toThrow();
  const teacher=await createAccount(admin,{username:'test-teacher',display_name:'测试老师',identity:'指导老师',org_unit:'秘书团&指导老师'});
  const settings=await reminderSettings(admin);
  const off={...settings.rules,event_approaching:false};
  await saveReminderSettings(admin,{version:settings.version,rules:off});
  await expect(saveReminderSettings(admin,{version:settings.version,rules:settings.rules})).rejects.toThrow('已更新');
  await processScheduledNotifications();
  expect(await one("SELECT id FROM notifications WHERE recipient_id=$1 AND kind='event_approaching'",[teacher.id])).toBeNull();
  const current=await reminderSettings(admin);
  await saveReminderSettings(admin,{version:current.version,rules:settings.rules});
  await processScheduledNotifications();await processScheduledNotifications();
  expect(await one("SELECT count(*)::int AS total FROM notifications WHERE recipient_id=$1 AND kind='event_approaching'",[teacher.id])).toEqual({total:1});
 },30000);
});
