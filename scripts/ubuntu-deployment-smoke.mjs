import assert from 'node:assert/strict';
import theme from '../packages/organization-assembly/theme.cjs';
const {contrast}=theme;
import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {mkdtemp,mkdir,readFile,realpath,rm,writeFile} from 'node:fs/promises';
import {createServer} from 'node:net';
import {request as httpRequest} from 'node:http';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {DatabaseSync} from 'node:sqlite';
import {deploymentRelease} from './deployment-build.mjs';
import {checkMotionLevels,checkAppearanceSurfaces,checkPersonalAppearance} from './appearance-smoke.mjs';
import {checkResponsiveWorkspace} from './responsive-smoke.mjs';
import {checkPhoneWorkspace} from './phone-smoke.mjs';
import {checkLoginStartup} from './login-smoke.mjs';
import {checkCalendar,checkDrawer,checkGuide,checkTabs} from './motion-smoke.mjs';
import {checkSharedWechat} from './shared-wechat-smoke.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const release=await deploymentRelease();
assert.ok(release.fresh,'先构建并记录当前平台的构建产物');
const base=await realpath(tmpdir());
const state=await mkdtemp(path.join(base,'org-ubuntu-'));
const password=randomBytes(24).toString('hex');
const linux=process.platform==='linux';
const reserve=createServer();
await new Promise((resolve,reject)=>reserve.once('error',reject).listen(0,'127.0.0.1',resolve));
const port=reserve.address().port;
await new Promise(resolve=>reserve.close(resolve));
const origin='http://127.0.0.1:'+port;
const env={...process.env,DEPLOYMENT_STATE_DIR:state,DEPLOYMENT_PORT:String(port),DEPLOYMENT_GATEWAY_PORT:'0',
 DEPLOYMENT_RELEASE:release.source,
};

function launch(command,args,overrides={}){
 const child=spawn(command,args,{cwd:root,env:{...env,...overrides},stdio:['ignore','pipe','pipe'],windowsHide:true});
 let log='';
 for(const stream of [child.stdout,child.stderr])stream.on('data',chunk=>{log=(log+chunk).slice(-10000);});
 const stopped=new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',(code,signal)=>resolve({code,signal}));});
 return {child,stopped,log:()=>log};
}

function start(init=false){
 const overrides={DEPLOYMENT_ADMIN_PASSWORD:init?password:''};
 return linux?launch('bash',['scripts/start-ubuntu.sh',...(init?['--init']:[])],overrides):
  launch(process.execPath,['scripts/deployment.mjs',...(init?['--initialize-only']:[])],overrides);
}

let running;
async function eventually(check,message){
 const deadline=Date.now()+90000;
 while(Date.now()<deadline){
  if(running?.child.exitCode!==null||running?.child.signalCode!==null)throw new Error(running?.log());
  try{const value=await check();if(value)return value;}catch(error){if(error instanceof assert.AssertionError)throw error;}
  await delay(350);
 }
 throw new Error(message);
}
async function request(base,route,{method='GET',token,body,status=200}={}){
 const response=await fetch(base+route,{method,headers:{...(token?{authorization:'Bearer '+token}:{}),
  ...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(6000)});
 const result=await response.json();
 assert.equal(response.status,status,JSON.stringify(result));
 return result;
}
function gatewayStatus(port,hostname,route){
 return new Promise((resolve,reject)=>{
  const client=httpRequest({hostname:'127.0.0.1',port,path:route,headers:{Host:hostname,'X-Forwarded-Proto':'https'},timeout:6000},res=>{
   res.resume();res.once('end',()=>resolve(res.statusCode));
  });
  client.once('timeout',()=>client.destroy(new Error('组织网关请求超时')));client.once('error',reject);client.end();
 });
}
async function pausePlatform(){
 if(!running||running.child.exitCode!==null||running.child.signalCode!==null)return;
 try{
  const {instance}=await request(origin,'/__deployment-build');
  await writeFile(path.join(state,'restart-request'),instance);
 }catch{running.child.kill('SIGTERM');}
 if((await Promise.race([running.stopped,delay(20000,'timeout', {ref:false})]))==='timeout'){
  running.child.kill('SIGKILL');
  throw new Error('总后台未正常退出');
 }
}

let ok=false;
try{
 const init=start(true);
 assert.equal((await init.stopped).code,0,init.log());
 assert.equal((await launch(process.execPath,['scripts/deployment-build.mjs','launch-check']).stopped).code,0);
 running=start();
 const version=await eventually(async()=>{
  const res=await fetch(origin+'/__deployment-build',{signal:AbortSignal.timeout(1500)});
  return res.ok?res.json():null;
 },'部署后台未启动');
 assert.equal(version.buildId,release.buildId);
 assert.equal(version.source,release.source);
 await request(origin,'/api/notification-extensions',{method:'POST',body:{},status:401});
 const {token}=await request(origin,'/api/login',{method:'POST',body:{password}});
 if(linux){
  const blocked=launch('bash',['scripts/rebuild-ubuntu.sh']);
  assert.equal((await blocked.stopped).code,1);
  assert.match(blocked.log(),/总后台正在运行/);
 }
 const org=await request(origin,'/api/organizations',{method:'POST',token,body:{
  name:'Ubuntu 验证组织',path_prefix:'ubuntu-test',quota_mib:16,max_upload_mib:8,
 }});
 assert.equal(org.workspace_mode,'two_level');
 assert.equal(org.task_card_mode,'simple');
 assert.deepEqual(Object.keys(org.features).filter(id=>org.features[id]).sort(),['animations','images','project_templates']);
 const orgRoute='/api/organizations/'+org.id;
 await eventually(async()=>{
  const status=await request(origin,orgRoute,{token});
  assert.notEqual(status.phase,'failed',status.runtime_error);
  return status.phase==='running';
 },'测试组织未启动');
 const guestBefore=await request(org.url,'/api/organization/runtime');
 assert.equal(guestBefore.brand.activation_available,true);
 assert.equal((await request(org.url,'/api/organization/brand')).activation_available,true);
 const activate=()=>request(org.url,'/api/auth/activate',{method:'POST',status:201,body:{code:org.activation_code,password}});
 if(process.env.DEPLOYMENT_PLAYWRIGHT_MODULE){
  const {chromium}=await import(process.env.DEPLOYMENT_PLAYWRIGHT_MODULE);
  const browser=await chromium.launch({executablePath:process.env.DEPLOYMENT_BROWSER_PATH,headless:true});
  try{
   const page=await browser.newPage();
   await page.goto(org.url+'/login');
   const link=page.getByRole('link',{name:'激活初始管理员'});
   await link.click();
   await page.getByLabel('组织激活码').waitFor();
   await activate();
   await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
   await page.getByLabel('用户名').waitFor();
   assert.equal(await link.count(),0);
   assert.equal(await page.getByLabel('组织激活码').count(),0);
  }finally{await browser.close();}
 }else await activate();
 assert.equal((await request(org.url,'/api/organization/brand')).activation_available,false);
 const activationCheck=await fetch(org.url+'/api/organization/runtime',{headers:{'If-None-Match':'"'+guestBefore.revision+'"'}});
 assert.equal(activationCheck.status,200);
 assert.equal((await activationCheck.json()).brand.activation_available,false);
 console.log('首次激活入口、跨窗口激活后隐藏及缓存更新通过');
 let {token:actor}=await request(org.url,'/api/auth/login',{method:'POST',status:201,body:{username:'admin',password}});
 assert.equal((await request(org.url,'/api/me',{token:actor})).role,'admin');
 const structurePath='/api/admin/semester-structure';
 const saveStructure=(body,status=200)=>request(org.url,structurePath,{method:'PATCH',token:actor,body,status});
 let structure=await request(org.url,structurePath,{token:actor});
 assert.ok(!structure.departments.some(d=>d.name==='观察员'));
 for(const name of ['系统管理员','观察员']){
  const fixed=structure.positions.find(p=>p.name===name);
  assert.ok(fixed.protected);
  await saveStructure({...structure,positions:structure.positions.filter(p=>p!==fixed)},400);
 }
 await saveStructure({...structure,positions:structure.positions.map(p=>p.name==='系统管理员'?{...p,tier:'restricted'}:p)},400);
 const tempDept={projects:[],all_projects:false,version:0,id:globalThis.crypto.randomUUID(),name:'临时测试部',position_ids:[]};
 structure=await saveStructure({...structure,departments:[...structure.departments,tempDept]});
 const removeTemp=()=>saveStructure({...structure,departments:structure.departments.filter(d=>d.id!==tempDept.id)});
 for(const deleted_at of [new Date().toISOString(),null,new Date().toISOString()]){
  structure=await saveStructure({...structure,departments:structure.departments.map(d=>d.id===tempDept.id?{...d,deleted_at}:d)});
  assert.equal(!!structure.departments.find(d=>d.id===tempDept.id).deleted_at,!!deleted_at);
 }
 structure=await removeTemp();
 assert.ok(!structure.departments.some(d=>d.id===tempDept.id));
 assert.equal((await request(org.url,'/api/admin/storage',{token:actor})).quota_bytes,org.quota_bytes);
 await request(org.url,'/api/organization/plugins',{token:actor,status:404});
 assert.equal((await fetch(origin+'/api/plugins',{headers:{authorization:'Bearer '+token}})).status,404);
 const endpoint='/api/organization/appearance';
 const initial=await request(org.url,endpoint);
 assert.deepEqual(initial,{style:'classic',version:0,colors:{},motion_level:'full',allow_personal:false});
 const runtimeUrl=org.url+'/api/organization/runtime';
 const guestRuntime=await request(org.url,'/api/organization/runtime');
 assert.equal(guestRuntime.actor,null);
 assert.equal(guestRuntime.personal_appearance,null);
 assert.equal((await request(org.url,'/api/organization/runtime',{token:actor})).personal_appearance,null);
 await request(org.url,'/api/me/appearance',{method:'PATCH',token:actor,body:{},status:403});
 await request(org.url,'/api/me/appearance',{method:'PATCH',body:{},status:401});
 assert.equal('plugins' in guestRuntime,false);
 const runtime=await fetch(runtimeUrl,{headers:{authorization:'Bearer '+actor}});
 assert.equal(runtime.status,200);
 const snapshot=await runtime.json();
 assert.equal(snapshot.actor.role,'admin');
 assert.equal(snapshot.brand.name,'Ubuntu 验证组织');
 assert.deepEqual(snapshot.appearance,initial);
 assert.equal(runtime.headers.get('etag'),'"'+snapshot.revision+'"');
 const conditional=await fetch(runtimeUrl,{headers:{authorization:'Bearer '+actor,'if-none-match':runtime.headers.get('etag')}});
 assert.equal(conditional.status,304);
 const update=(body,status=200)=>request(org.url,endpoint,{method:'PATCH',token:actor,body,status});
 const change={expected_version:0,style:'journal',colors:{primary:'#245982'}};
 await update({...change,allow_personal:'false'},400);
 await update({...change,motion_level:'turbo'},400);
 await update({...change,style:'custom.css'},400);
 await update({...change,colors:{primary:'url(test)'}},400);
 await update({...change,colors:{radius:'#555555'}},400);
 const saved=await update(change);
 await update(change,409);
 assert.equal(saved.version,1);
 const updated=await request(org.url,'/api/organization/runtime',{token:actor});
 assert.notEqual(updated.revision,snapshot.revision);
 assert.deepEqual(updated.appearance,saved);
 assert.deepEqual((await request(org.url,'/api/organization/runtime')).appearance,saved);
 const create=(route,body)=>request(org.url,'/api/'+route,{method:'POST',token:actor,status:201,body});
 const activities=()=>request(org.url,'/api/workspace/activities',{token:actor});
 assert.deepEqual(await activities(),{activities:[],standalone_projects:[]});
 assert.deepEqual((await request(org.url,'/api/calendar',{token:actor})).pending,[]);
 const project=await create('projects',{name:'文件版本验证'});
 const event=await create('projects/'+project.id+'/events',{canonical_name:'验证活动'});
 const venue=await create('tasks',{project_id:project.id,event_id:event.id,title:'地点',template_key:'venue'});
 const venuePath='/api/tasks/'+venue.id;
 const original=await request(org.url,venuePath,{token:actor});
 assert.equal(original.workspace.components.length,0);
 const locationPatch={expected_version:original.version,event_expected_version:original.event.version,event_location_spec:{value:'礼堂',certainty:'tentative'},workspace:original.workspace};
 await request(org.url,venuePath,{method:'PATCH',token:actor,body:locationPatch});
 const savedEvent=await request(org.url,'/api/events/'+event.id,{token:actor});
 assert.deepEqual(savedEvent.location_spec,locationPatch.event_location_spec);
 await request(org.url,'/api/events/'+event.id,{method:'PATCH',token:actor,body:{expected_version:savedEvent.version,location_spec:{value:'教室',certainty:'confirmed'}}});
 const synced=await request(org.url,venuePath,{token:actor});
 assert.equal(synced.event.location_spec.value,'教室');
 assert.equal(synced.workspace.state,'done');
 await request(org.url,venuePath,{method:'PATCH',token:actor,body:{...locationPatch,expected_version:synced.version},status:409});
 const task=await create('tasks',{project_id:project.id,event_id:event.id,title:'资料',template_key:'file'});
 const form=new FormData();
 form.append('file',new Blob(['version-one']),'reader-test.txt');
 const attached=await fetch(org.url+'/api/tasks/'+task.id+'/assets',{method:'POST',body:form,headers:{authorization:'Bearer '+actor}});
 assert.equal(attached.status,201);
 const attachment=await attached.json();
 const assetId=attachment.asset_id,versionId=attachment.version_id;
 const fileResponse=await fetch(org.url+'/api/assets/'+assetId+'/versions/'+versionId+'/download',{headers:{authorization:'Bearer '+actor}});
 assert.equal(await fileResponse.text(),'version-one');
 const saveVersion=()=>{
  const data=new FormData();
  data.append('asset_id',assetId);data.append('expected_version_id',versionId);
  data.append('file',new Blob(['version-two']),'reader-test.txt');
  return fetch(org.url+'/api/assets/upload',{method:'POST',body:data,headers:{authorization:'Bearer '+actor}});
 };
 const savedVersion=await saveVersion();
 assert.equal(savedVersion.status,201);
 assert.equal((await saveVersion()).status,409);
 if(process.env.DEPLOYMENT_PLAYWRIGHT_MODULE){
  const boardTask=await create('tasks',{project_id:project.id,event_id:event.id,title:'现场协调',simple_kind:'message_board'});
  await request(org.url,'/api/people',{method:'POST',token:actor,status:201,body:{username:'reader',display_name:'普通成员',identity:'观察员'}});
  const {chromium}=await import(process.env.DEPLOYMENT_PLAYWRIGHT_MODULE);
  const browser=await chromium.launch({executablePath:process.env.DEPLOYMENT_BROWSER_PATH,headless:true});
  try{
   const consolePage=await browser.newPage(),consoleErrors=[];
   consolePage.on('pageerror',error=>consoleErrors.push(error.message));
   await consolePage.goto(origin);
   await consolePage.getByLabel('平台管理员密码').fill(password);
   await consolePage.getByRole('button',{name:'登录',exact:true}).click();
   await consolePage.locator('#platform-navigation [data-page]').last().waitFor();
   assert.deepEqual(await consolePage.locator('#platform-navigation [data-page]').allTextContents(),['组织列表','通知渠道','服务器管理','协作授权','平台操作记录']);
   const next=()=>consolePage.getByRole('button',{name:'下一步',exact:true}).click();
   await consolePage.getByRole('button',{name:'新建组织'}).click();
   await consolePage.locator('#org-form input[name="name"]').fill('向导演示');
   await checkGuide(consolePage,next);
   await consolePage.getByRole('heading',{name:'选择工作台的样子'}).waitFor();
   assert.equal(await consolePage.locator('[name="mode"]').inputValue(),'two_level');
   assert.equal(await consolePage.locator('[name="cardMode"]').inputValue(),'simple');
   for(const mode of ['full','simple']){
    await consolePage.locator('[name="cardMode"]').selectOption(mode);
    await consolePage.locator('.workspace-preview img[src="/guide-'+mode+'.png"]').evaluate(img=>img.decode());
   }
   await next();await next();
   await consolePage.locator('[name="review"]').check();
   await next();await consolePage.getByRole('button',{name:'上一步'}).click();
   assert.ok(await consolePage.locator('[name="review"]').isChecked());
   await consolePage.locator('[name="review"]').uncheck();
   await next();await next();await next();
   await consolePage.getByRole('button',{name:'创建组织'}).waitFor();
   const selected=await consolePage.locator('.guide-review').textContent();
   for(const word of ['向导演示','项目模板','网页动效','图片库','总计 5 GB'])assert.ok(selected.includes(word));
   assert.ok(!/志愿者库|作品库|任务审核/.test(selected));
   await consolePage.getByRole('button',{name:'取消',exact:true}).click();
   await consolePage.locator('#platform-navigation [data-page="channels"]').click();
   await consolePage.getByRole('button',{name:'新建第三方通知 API'}).waitFor();
   for(const type of ['微信服务号模板消息','微信公众号订阅通知','邮件','第三方通知 API']){
    await consolePage.locator('.list-row').filter({hasText:type}).getByRole('button',{name:'提示'}).click();
    await consolePage.locator('dialog[open] .provider-diagram').first().waitFor();
    await consolePage.locator('dialog[open] .provider-example img').evaluate(img=>img.decode());
    await consolePage.keyboard.press('Escape');
   }
   await consolePage.getByRole('button',{name:'新建第三方通知 API'}).click();
   for(const [label,value] of Object.entries({'渠道名称':'站点提醒','成员看到的服务名称':'测试接收服务','HTTPS 接口地址':'https://example.invalid/test',
    '签名密钥':'x'.repeat(32),'成员如何找到编号':'打开个人设置查看编号'}))await consolePage.getByLabel(label).fill(value);
   await consolePage.getByRole('button',{name:'保存渠道'}).click();
   await consolePage.getByText(/渠道已保存/).waitFor();
   const panel=consolePage.locator('dialog[open]');
   const uploadPlugin=()=>consolePage.getByRole('button',{name:'上传通知插件'}).click();
   await uploadPlugin();
   await panel.getByRole('button',{name:'预览 Bark'}).click();
   await panel.getByText('https://api.day.app/push',{exact:true}).waitFor();
   await panel.getByLabel('选择插件文件').setInputFiles(path.join(root,'packages/notification-channels/examples/pushover.json'));
   await panel.getByText('https://api.pushover.net/1/messages.json',{exact:true}).waitFor();
   if(process.env.ORG_STYLE_SCREENSHOTS)await consolePage.screenshot({animations:'disabled',path:path.join(process.env.ORG_STYLE_SCREENSHOTS,'plugin-preview.png')});
   await panel.getByRole('button',{name:'确认安装'}).click();
   await consolePage.getByRole('button',{name:'新建 Pushover'}).click();
   await consolePage.getByLabel('渠道名称').fill('活动推送');
   await consolePage.getByLabel('渠道凭证').fill('example-token-for-local-testing');
   await consolePage.getByRole('button',{name:'保存渠道'}).click();
   await consolePage.getByText(/渠道已保存/).waitFor();
   await consolePage.locator('.channel-entry').filter({hasText:'活动推送'}).waitFor();
   await consolePage.locator('.extension-entry').getByRole('button',{name:'卸载'}).click();
   await consolePage.getByText(/请先删除使用此插件的渠道/).waitFor();
   await consolePage.locator('#platform-navigation [data-page="organizations"]').click();
   await consolePage.locator('.list-row').filter({hasText:org.name}).getByRole('link',{name:'进入组织'}).click();
   await consolePage.waitForURL('**/organizations/'+org.id);
   assert.equal(await consolePage.locator('.management-entry').count(),13);
   await consolePage.getByRole('link',{name:/通知渠道/}).click();
   await consolePage.getByLabel('第三方通知 API').selectOption({label:'站点提醒'});
   await consolePage.getByLabel('Pushover').selectOption({label:'活动推送'});
   await consolePage.locator('.channel-pick').filter({hasText:'Pushover'}).getByRole('button',{name:'提示'}).click();
   await panel.getByText('https://api.pushover.net',{exact:true}).waitFor();
   await consolePage.keyboard.press('Escape');
   await consolePage.getByLabel('固定前缀').fill('【测试】');
   await consolePage.getByLabel('固定后缀').fill(' · 校务');
   await consolePage.locator('.event-picks input').last().uncheck();
   await consolePage.getByRole('button',{name:'保存通知配置'}).click();
   await consolePage.getByText('通知配置已保存',{exact:true}).waitFor();
   await consolePage.getByRole('navigation',{name:'当前位置'}).getByRole('link',{name:org.name,exact:true}).click();
   await consolePage.getByRole('link',{name:/访问地址/}).click();
   await consolePage.getByRole('heading',{name:'访问地址',exact:true}).waitFor();
   await consolePage.getByRole('navigation',{name:'当前位置'}).getByRole('link',{name:org.name,exact:true}).click();
   await consolePage.getByRole('link',{name:/运行与日志/}).click();
   await consolePage.getByRole('button',{name:'API 运行日志',exact:true}).waitFor();
   await consolePage.locator('#platform-navigation [data-page="channels"]').click();
   await uploadPlugin();
   const plugin=JSON.parse(await readFile(path.join(root,'packages/notification-channels/examples/pushover.json'),'utf8'));
   plugin.version=2;
   plugin.notification.message='请打开组织工作台查看待办。';
   await panel.getByLabel('选择插件文件').setInputFiles({
    name:'pushover-v2.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(plugin)),
   });
   await panel.getByText(/本次升级会更新 1 个渠道/).filter({hasText:org.name}).waitFor();
   await panel.getByRole('button',{name:'确认升级'}).click();
   await consolePage.getByText(/已升级「Pushover」/).waitFor();
   const savedProfiles=await request(origin,'/api/notification-profiles',{token});
   assert.equal(savedProfiles.extensions.ext_pushover.version,2);
   assert.equal(savedProfiles.profiles.find(item=>item.type==='ext_pushover').config.has_secret,true);
   assert.ok(!JSON.stringify(savedProfiles).includes('example-token-for-local-testing'));
   const personal=await request(org.url,'/api/me/notification-channels',{token:actor});
   assert.ok(personal.channels.some(item=>item.host==='api.pushover.net'));
   assert.doesNotMatch(JSON.stringify(personal),/example-token-for-local-testing|binding_key|manifest|admin_guide/);
   assert.deepEqual(consoleErrors,[]);
   await consolePage.close();
   const page=await browser.newPage(),errors=[];
   page.on('pageerror',e=>errors.push(e.message));
   page.setDefaultTimeout(9000);
   page.setDefaultNavigationTimeout(30000);
   const screenshot=async name=>{
    if(!process.env.ORG_STYLE_SCREENSHOTS)return;
    await page.waitForTimeout(400);
    await page.screenshot({path:path.join(process.env.ORG_STYLE_SCREENSHOTS,name+'.png'),fullPage:true});
   };
   await page.setViewportSize({width:1440,height:900});
   await page.goto(org.url+'/login?next=/admin/appearance');
   await page.getByLabel('用户名').fill('admin');
   await page.getByLabel('密码',{exact:true}).fill(password);
   await page.getByRole('button',{name:'登录工作台'}).click();
   const saveAppearance=async(body,status=200)=>{
    const reply=await page.evaluate(async({endpoint,body})=>{
     const res=await fetch(endpoint,{method:'PATCH',headers:{'Content-Type':'application/json',authorization:'Bearer '+localStorage.getItem('org_token')},body:JSON.stringify(body)});
     return {status:res.status,data:await res.json()};
    },{endpoint,body});
    assert.equal(reply.status,status,JSON.stringify(reply.data));
    return reply.data;
   };
   const choose=async id=>{
    await page.locator('[data-style="'+id+'"]').click();
    await page.locator('html[data-organization-style="'+id+'"]').waitFor();
   };
   await page.locator('[data-style="journal"][aria-pressed="true"]').waitFor();
   await screenshot('journal');
   await checkTabs(page);
   await checkMotionLevels(page);
   const radius=()=>page.locator('.style-actions .btn-primary').evaluate(el=>getComputedStyle(el).borderRadius);
   await choose('grid');
   assert.equal(await radius(),'0px');
   await screenshot('grid');
   await page.getByRole('button',{name:'取消预览'}).click();
   await page.locator('html[data-organization-style="journal"]').waitFor();
   assert.equal(await radius(),'3px');
   await choose('tide');
   assert.equal(await radius(),'28px');
   await page.getByRole('button',{name:'保存外观'}).click();
   await page.getByText('已保存，组织成员将看到新的外观。').waitFor();
   await page.reload();
   await page.locator('[data-style="tide"][aria-pressed="true"]').waitFor();
   assert.equal((await request(org.url,endpoint)).style,'tide');
   await screenshot('tide');
   for(const size of [768,390,1440]){
    await page.setViewportSize({width:size,height:900});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),size);
    if(size!==1440)await screenshot('tide-'+size);
   }
   await choose('dusk');
   await page.evaluate(()=>scrollTo(0,0));
   await screenshot('dusk');
   await page.getByRole('button',{name:'经典配色'}).click();
   assert.equal(await page.locator('.palette-choice').count(),20);
   assert.equal(await page.locator('.palette-choice .sample-tasks i').count(),80);
   await page.getByRole('button',{name:'黑底金黄'}).click();
   await page.locator('html[data-organization-scheme="dark"][data-organization-style="classic"]').waitFor();
   const colors=await page.evaluate(()=>Object.fromEntries(['buttonText','button','text','card','sidebarText','sidebar'].map(key=>[key,getComputedStyle(document.documentElement).getPropertyValue('--org-'+key).trim()])));
   for(const [ink,surface] of [['buttonText','button'],['text','card'],['sidebarText','sidebar']])assert.ok(contrast(colors[ink],colors[surface])>=4.5);
   await page.getByRole('button',{name:'微调颜色'}).click();
   assert.equal(await page.locator('.task-preview [data-task-state]').count(),4);
   await page.getByLabel('主色色值',{exact:true}).fill('#abcdef');
   assert.equal(await page.getByLabel('主色',{exact:true}).inputValue(),'#abcdef');
   await page.getByRole('button',{name:'取消预览'}).click();
   await page.locator('html[data-organization-style="tide"]').waitFor();
   console.log('原生外观预览、取消、保存、跨尺寸布局、经典配色和微调通过');
   await page.goto(org.url+'/admin/departments');
   await page.getByText('当前及未来学期',{exact:true}).waitFor();
   await page.getByLabel('新部门名称').waitFor();
   await page.getByRole('button',{name:'下一个学期',exact:true}).click();
   await page.locator('.structure-term').getByText('下一学期',{exact:true}).waitFor();
   await page.getByLabel('新部门名称').waitFor();
   await page.getByRole('button',{name:'上一个学期',exact:true}).click();
   await page.getByText('当前及未来学期',{exact:true}).waitFor();
   const department=page.locator('details.structure-department').filter({hasText:'验证自动保存'});
   await page.getByLabel('新部门名称').fill('验证自动保存');
   await page.getByLabel('新部门名称').press('Enter');
   await page.getByText('已自动保存',{exact:true}).waitFor();
   await page.reload();
   await department.locator('summary').click();
   assert.equal(await page.getByLabel('系统管理员权限级别').isDisabled(),true);
   assert.equal(await page.getByLabel('观察员权限级别').isEnabled(),true);
   for(const name of ['系统管理员','观察员'])assert.ok(await page.getByRole('button',{name:'移除职务 '+name,exact:true}).isDisabled());
   await department.getByText('撤销部门').click();
   page.once('dialog',dialog=>dialog.accept());
   await page.getByRole('button',{name:'永久删除',exact:true}).click();
   await page.getByText('已自动保存',{exact:true}).waitFor();
   await page.reload();
   await page.getByLabel('新部门名称').waitFor();
   assert.equal(await page.getByText('验证自动保存',{exact:true}).count(),0);
   await page.goto(org.url+'/admin');
   const entry=page.locator('.admin-entry').filter({hasText:'组织外观'});
   await entry.waitFor();
   assert.equal(await entry.evaluate(el=>getComputedStyle(el).borderRadius),'24px');
   await screenshot('tide-admin');
   await page.goto(org.url+'/');
   await page.locator('.home-lower .panel').first().waitFor();
   await screenshot('tide-home');
   await checkCalendar(page);
   await checkDrawer(page);
   const orgConfig=await request(origin,orgRoute,{token});
   await request(origin,orgRoute+'/configure',{method:'PATCH',token,body:{revision:orgConfig.revision,features:{announcement:true,animations:false,project_templates:false}}});
   await page.reload();
   await checkCalendar(page,false);
   for(const route of ['/admin/templates']){
    await page.goto(org.url+route);
    await page.getByText('项目模板已关闭',{exact:true}).waitFor();
   }
   await page.goto(org.url+'/admin/appearance');
   await page.locator('.style-grid').waitFor();
   assert.equal(await page.locator('.motion-picker').count(),0);
   const persisted=await request(org.url,endpoint);
   const previous={expected_version:persisted.version,style:persisted.style,colors:persisted.colors};
   await saveAppearance({...previous,motion_level:'subtle'},403);
   assert.equal((await saveAppearance(previous)).motion_level,'full');
   const disabled=await request(origin,orgRoute,{token});
   await request(origin,orgRoute+'/configure',{method:'PATCH',token,body:{revision:disabled.revision,features:{animations:true,ai:true,project_templates:true}}});
   await page.goto(org.url+'/admin/templates');
   await page.getByRole('button',{name:'导入模板'}).waitFor();
   console.log('向导换步、标签指示、连续翻月、键盘、减少动态效果、移动导航和组织动效开关通过');
   await page.goto(org.url+'/');
   await page.getByRole('link',{name:'组织公告'}).click();
   await page.getByRole('button',{name:'编辑公告'}).click();
   await page.getByLabel('公告标题').fill('本周计划');
   await page.getByLabel('正文').fill('周五下午举办读书会。');
   await page.getByRole('button',{name:'发布公告'}).click();
   await page.getByText('周五下午举办读书会。').waitFor();
   const login=await request(org.url,'/api/auth/login',{method:'POST',status:201,body:{username:'reader',password:'12345'}});
   assert.equal((await request(org.url,'/api/organization/announcement',{token:login.token})).content,'周五下午举办读书会。');
   for(const route of [endpoint,'/api/organization/announcement'])await request(org.url,route,{method:'PATCH',token:login.token,body:{},status:403});
   const member=await browser.newPage();
   await member.goto(org.url+'/login?next=/announcement');
   await member.getByLabel('用户名').fill('reader');
   await member.getByLabel('密码',{exact:true}).fill('12345');
   await member.getByRole('button',{name:'登录工作台'}).click();
   await member.getByText('周五下午举办读书会。').waitFor({timeout:9000});
   assert.equal(await member.getByRole('button',{name:'编辑公告'}).count(),0);
   await checkPersonalAppearance({page,member,org,request});
   await member.goto(org.url+'/admin/templates');
   await member.getByText('仅系统管理员可访问',{exact:true}).waitFor();
   await member.close();
   console.log('公告发布、普通成员只读、组织外观管理权限通过');
   await page.goto(org.url+'/assets');
   await page.locator('.library-file-title').filter({hasText:'reader-test.txt'}).last().click();
   await page.waitForURL('**/assets/'+assetId);
   // A local webhook config is used only for the binding UI. No message is submitted.
   const settings=await request(origin,orgRoute+'/notification-channels',{token});
   assert.ok(settings.refs.webhook&&settings.refs.ext_pushover);
   assert.ok(!JSON.stringify(settings).includes('example-token-for-local-testing'));
   assert.equal(settings.prefix,'【测试】');assert.equal(settings.suffix,' · 校务');
   assert.equal(Object.keys(settings.routes.by_kind).length,1);
   const locationUrl=org.url+'/events/'+event.id+'?task='+venue.id;
   await page.goto(locationUrl);
   const location=page.getByRole('dialog',{name:'地点',exact:true});
   const locationInput=location.locator('.location-field').getByRole('textbox',{name:'活动地点'});
   await locationInput.fill('实验楼 102 室');
   const deadlineSelector=location.locator('.deadline-trigger');
   await deadlineSelector.click();
   await location.getByRole('button',{name:'指定日期'}).click();
   await location.locator('.deadline-days button').first().click();
   await location.getByLabel('日期暂定').check();
   await screenshot('task-deadline');
   await deadlineSelector.click();
   assert.equal(await location.locator('textarea').count(),0);
   assert.equal(await location.getByText('留言板',{exact:true}).count(),0);
   await location.getByRole('button',{name:'关闭',exact:true}).click();
   await location.waitFor({state:'hidden'});
   await page.goto(locationUrl);
   await locationInput.waitFor();
   assert.equal(await locationInput.inputValue(),'实验楼 102 室');
   assert.match(await deadlineSelector.innerText(),/01.*暂定/);
   await page.goto(org.url+'/settings');
   const openReceiver=name=>page.locator('.wechat-account-panel').filter({hasText:name}).getByRole('button',{name:'绑定账号',exact:true}).click();
   await openReceiver('Pushover');
   const pluginGuide=page.getByRole('dialog',{name:'填写你的 User Key'});
   await pluginGuide.getByText('api.pushover.net',{exact:true}).waitFor();
   await pluginGuide.getByLabel('User Key').fill('example-key');
   if(process.env.ORG_STYLE_SCREENSHOTS)await page.screenshot({animations:'disabled',path:path.join(process.env.ORG_STYLE_SCREENSHOTS,'plugin-binding.png')});
   await pluginGuide.getByRole('button',{name:'关闭'}).click();
   await pluginGuide.waitFor({state:'hidden'});
   console.log('通知插件预览、上传、安装、渠道配置、升级、卸载保护、组织选用与成员向导通过');
   await openReceiver('测试接收服务');
   await page.getByRole('dialog',{name:'填写你的接收编号'}).getByText('打开个人设置查看编号').waitFor();
   assert.equal(await page.locator('.binding-guide input').count(),1);
   await page.getByRole('dialog',{name:'填写你的接收编号'}).getByRole('button',{name:'关闭'}).click();
   await openReceiver('测试接收服务');
   await page.getByRole('dialog',{name:'填写你的接收编号'}).waitFor();
   await page.keyboard.press('Escape');
   await page.getByRole('dialog',{name:'填写你的接收编号'}).waitFor({state:'hidden'});
   const current=await request(org.url,endpoint);
   await saveAppearance({expected_version:current.version,style:'dusk',colors:{}});
   await checkAppearanceSurfaces({page,org,task:boardTask,event,screenshot});
   await saveAppearance({expected_version:(await request(org.url,endpoint)).version,style:'classic',colors:{}});
   await checkResponsiveWorkspace({page,org,event,task:boardTask});
   await checkPhoneWorkspace({browser,page,org,event,task:boardTask});
   actor=await page.evaluate(()=>localStorage.getItem('org_token'));
   const ownProject=await create('projects',{name:'同名活动验证'});
   const own=await create('projects/'+ownProject.id+'/events',{
    canonical_name:'未分类',time_spec:{date:{value:'2026-12-30',certainty:'confirmed'},time_of_day:{start:'13:30',end:'15:00',certainty:'confirmed'}},
    location_spec:{value:'礼堂',certainty:'confirmed'},
   });
   const rows=[['date','日期','2026/12/30'],['time','具体时间','13:30 — 15:00'],['venue','地点','礼堂']];
   const taskIds=new Map();
   for(const [template_key,title] of rows){
    const added=await create('tasks',{project_id:ownProject.id,event_id:own.id,title,template_key});
    taskIds.set(template_key,added.id);
    const route='/api/tasks/'+added.id;
    const detail=await request(org.url,route,{token:actor});
    const workspace=template_key==='venue'?{template_key:'note'}:{components:[]};
    await request(org.url,route,{method:'PATCH',token:actor,body:{expected_version:detail.version,workspace},status:400});
   }
   for(const width of [360,1280]){
    await page.setViewportSize({width,height:820});
    await page.goto(org.url+'/events/'+own.id);
    for(const [key,title,value] of rows){
     const label=page.locator('.event-progress-table .onsite-task-name').filter({hasText:title+'：'+value});
     await label.waitFor({timeout:8000});
     const cell=label.locator('xpath=ancestor::tr').locator('.event-task-description');
     assert.equal(await cell.count(),1);
     if(await cell.locator('.phone-add-note').count())await cell.locator('.phone-add-note').click();
     const editor=cell.locator('textarea');
     assert.equal(await editor.inputValue(),width===360?'':title+'补充说明');
     const note=title+(width===360?'补充说明':'修改说明');
     await editor.fill(note);
     const route='/api/tasks/'+taskIds.get(key);
     const saved=page.waitForResponse(r=>r.url().endsWith(route)&&r.request().method()==='PATCH');
     await editor.blur();
     assert.ok((await saved).ok());
     assert.equal((await request(org.url,route,{token:actor})).notes,note);
    }
   }
   console.log('日期、具体时间、地点跟随任务名显示，手机填写说明、桌面重读与修改通过');
   const loose=await create('tasks',{title:'待归类任务',template_key:'note'});
   const matching=async()=>(await activities()).activities.filter(item=>item.name==='未分类');
   assert.equal((await matching()).length,2);
   await request(org.url,'/api/task/'+loose.id,{method:'DELETE',token:actor});
   assert.deepEqual((await matching()).map(item=>item.id),[own.id]);
   await checkLoginStartup({browser,org,configure:async body=>{
    const {revision}=await request(origin,orgRoute,{token});
    await request(origin,orgRoute+'/configure',{method:'PATCH',token,body:{...body,revision}});
   }});
   assert.deepEqual(errors,[]);
  }finally{await browser.close();}
 }
 assert.deepEqual(await request(origin,'/__deployment-build'),version);
 assert.equal((await deploymentRelease()).source,release.source);
 await request(origin,'/api/server/domain',{method:'PATCH',token,body:{base_domain:'org-os.example.org',access_mode:'domain'}});
 const server=await request(origin,'/api/server',{token});
 assert.equal(await gatewayStatus(server.gateway_port,'org-os.example.org','/ubuntu-test/login'),200);
 assert.equal(await gatewayStatus(server.gateway_port,'wrong.example.org','/ubuntu-test/login'),404);
 assert.equal(await gatewayStatus(server.gateway_port,'org-os.example.org','/ubuntu-test/api/internal/deployment'),404);
 await checkSharedWechat({request,eventually,org,origin,token,password,server});
 await pausePlatform();

 ok=true;
 console.log('部署初始化、组织启动、域名网关与运行版本通过');
}finally{
 try{await pausePlatform();}finally{
  if(ok){
   const resolved=await realpath(state);
   if(path.dirname(resolved)===base&&path.basename(resolved).startsWith('org-ubuntu-'))
    await rm(resolved,{recursive:true,force:true,maxRetries:4});
  }else{
   console.error(running?.log()||'');
   console.error('测试数据位置 '+state);
  }
 }
}
