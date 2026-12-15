import {scheduleMaintenance} from './space-maintenance.mjs';
import {platformUpdates} from './deployment-updates.mjs';
import {organizationTransfers} from './deployment-backups.mjs';
import {loginJpeg} from './login-image.mjs';
import assembly from '../packages/organization-assembly/catalog.cjs';
import {createServer} from 'node:http';
import {execFile} from 'node:child_process';
import {createServer as createSocket} from 'node:net';
import {createCipheriv,createDecipheriv,createHash,createHmac,randomBytes,randomInt,randomUUID,scryptSync,timingSafeEqual} from 'node:crypto';
import {mkdir,readFile,stat,statfs,writeFile} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import {freemem,totalmem} from 'node:os';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {organizationRuntime,atomicWrite} from './deployment-runtime.mjs';
import {stateDir,dbPath,registryVersion,incompatibleRegistry} from './deployment-state.mjs';
import {hostnameFromHost,organizationHostname,tenantGateway,forward,gatewayError} from './deployment-gateway.mjs';
import {deploymentSharing} from './deployment-sharing.mjs';
import {deploymentFederation,federationPath} from './deployment-federation.mjs';
import permissionCatalog from '../packages/organization-permissions/catalog.cjs';
import {channelRegistry} from './deployment-channels.mjs';
import {sharedWechat,sharedCallback} from './deployment-wechat.mjs';
import notificationCatalog from '../packages/notification-channels/config.cjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const port=Number(process.env.DEPLOYMENT_PORT||43890);
if(!Number.isInteger(port)||port<1024||port>65535)throw new Error('DEPLOYMENT_PORT 无效');
const gatewayPort=Number(process.env.DEPLOYMENT_GATEWAY_PORT??(port===43890?43891:0));
if(!Number.isInteger(gatewayPort)||gatewayPort!==0&&(gatewayPort<1024||gatewayPort>65535||gatewayPort===port))
  throw new Error('DEPLOYMENT_GATEWAY_PORT 无效');
try{
  await Promise.all(['apps/api/dist/main.js','apps/web/.next/BUILD_ID'].map(file=>stat(path.join(root,file))));
}catch{throw new Error('请先运行 npm run build 构建组织应用');}
const origin='http://127.0.0.1:'+port;
const runningBuild={source:process.env.DEPLOYMENT_RELEASE||'',buildId:(await readFile(path.join(root,'apps/web/.next/BUILD_ID'),'utf8')).trim(),instance:randomUUID()};
const exists=file=>stat(file).then(()=>true,error=>{if(error.code==='ENOENT')return false;throw error;});
await mkdir(stateDir,{recursive:true,mode:0o700});
const instanceLock=new DatabaseSync(path.join(stateDir,'platform-lock.sqlite'));
try{instanceLock.exec('PRAGMA busy_timeout=100; BEGIN EXCLUSIVE');}
catch{throw new Error('此数据目录已有一个部署平台正在运行');}
const keyPath=path.join(stateDir,'registry.key');
if(!(await exists(keyPath))){
  if(await exists(dbPath))throw new Error('缺少原有部署平台密钥文件 registry.key');
  await writeFile(keyPath,randomBytes(32),{flag:'wx',mode:0o600});
}
const key=await readFile(keyPath);
if(key.length!==32)throw new Error('部署平台密钥文件无效');
const db=new DatabaseSync(dbPath);
if(incompatibleRegistry(db))
  throw new Error(`总后台数据库格式不匹配（${dbPath}）。请保留原目录，并将 DEPLOYMENT_STATE_DIR 指向新的空目录。`);
db.exec(`PRAGMA journal_mode=WAL;
  BEGIN IMMEDIATE;
  CREATE TABLE IF NOT EXISTS owner(id INTEGER PRIMARY KEY CHECK(id=1), hash TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS platform_settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS organizations(id TEXT PRIMARY KEY, api_port INTEGER UNIQUE NOT NULL, web_port INTEGER UNIQUE NOT NULL,
    settings TEXT NOT NULL, secrets TEXT NOT NULL, enabled INTEGER NOT NULL, revision INTEGER NOT NULL, data_slot TEXT NOT NULL DEFAULT 'data');
  CREATE TABLE IF NOT EXISTS grants(id TEXT PRIMARY KEY, host TEXT NOT NULL, guest TEXT NOT NULL,
    project_id TEXT NOT NULL, project_name TEXT NOT NULL, access TEXT NOT NULL, expires INTEGER NOT NULL,
    status TEXT NOT NULL, members TEXT NOT NULL, show_text INTEGER NOT NULL DEFAULT 0,
    event_id TEXT,event_name TEXT,code_digest TEXT,public_id TEXT,link_kind TEXT,remote_peer TEXT,remote_grant TEXT,remote_host_name TEXT);
  CREATE INDEX IF NOT EXISTS grants_scope ON grants(host,guest,project_id);
  CREATE TABLE IF NOT EXISTS federation_peers(id TEXT PRIMARY KEY,name TEXT NOT NULL,origin TEXT NOT NULL,secrets TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS federation_nonces(peer TEXT NOT NULL,nonce TEXT NOT NULL,expires INTEGER NOT NULL,PRIMARY KEY(peer,nonce));
  CREATE INDEX IF NOT EXISTS federation_nonce_expiration ON federation_nonces(expires);
  CREATE TABLE IF NOT EXISTS federation_grants(id TEXT PRIMARY KEY,parent TEXT NOT NULL,peer TEXT NOT NULL,guest TEXT NOT NULL,
    UNIQUE(parent,peer,guest));
  CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY, at TEXT NOT NULL, action TEXT NOT NULL, organization TEXT,
    detail TEXT NOT NULL);
  PRAGMA user_version=${registryVersion};
  COMMIT;
`);
const query=(sql,...args)=>db.prepare(sql).all(...args);
const one=(sql,...args)=>db.prepare(sql).get(...args);
const run=(sql,...args)=>db.prepare(sql).run(...args);
db.exec("CREATE UNIQUE INDEX IF NOT EXISTS organization_domain ON organizations(json_extract(settings,'$.domain')) WHERE json_extract(settings,'$.domain')<>''");
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS grant_code ON grants(code_digest) WHERE code_digest IS NOT NULL');
db.exec('CREATE INDEX IF NOT EXISTS grant_public_guest ON grants(public_id,guest)');
const secret=(bytes=32)=>randomBytes(bytes).toString('hex');
const hash=(value,salt)=>scryptSync(value,salt,48);
const bootstrap=process.env.DEPLOYMENT_ADMIN_PASSWORD;
delete process.env.DEPLOYMENT_ADMIN_PASSWORD;
const initializing=process.argv.includes('--initialize-only');
if(!one('SELECT id FROM owner')){
  if(typeof bootstrap!=='string'||bootstrap.length<14||bootstrap.length>256)
    throw new Error('首次运行需通过 DEPLOYMENT_ADMIN_PASSWORD 设置至少 14 个字符的平台管理员密码');
  const salt=secret(16);
  run('INSERT INTO owner VALUES(1,?)',salt+'.'+hash(bootstrap,salt).toString('hex'));
}
if(initializing){
  db.close();instanceLock.close();
  console.log('部署后台账户已准备就绪。');
  process.exit(0);
}

function seal(id,value){
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);
  cipher.setAAD(Buffer.from(id));
  return Buffer.concat([iv,cipher.update(JSON.stringify(value),'utf8'),cipher.final(),cipher.getAuthTag()]).toString('base64');
}
function unseal(id,value){
  const data=Buffer.from(value,'base64');
  const cipher=createDecipheriv('aes-256-gcm',key,data.subarray(0,12));
  cipher.setAAD(Buffer.from(id));
  cipher.setAuthTag(data.subarray(-16));
  return JSON.parse(Buffer.concat([cipher.update(data.subarray(12,-16)),cipher.final()]).toString('utf8'));
}
const readSecrets=org=>unseal(org.id,org.secrets);
function record(action,organization=null,detail={}){
  run('INSERT INTO audit(at,action,organization,detail) VALUES(?,?,?,?)',new Date().toISOString(),action,organization,JSON.stringify(detail));
}
const parsed=row=>row?{...row,settings:JSON.parse(row.settings)}:null;
const find=id=>parsed(one('SELECT * FROM organizations WHERE id=?',id));
const organizations=()=>query('SELECT * FROM organizations ORDER BY rowid').map(parsed);
const platformSetting=key=>one('SELECT value FROM platform_settings WHERE key=?',key)?.value;
const savePlatformSetting=(key,value)=>run('INSERT OR REPLACE INTO platform_settings(key,value) VALUES(?,?)',key,value);
const baseDomain=()=>platformSetting('base_domain')||'';
if(!platformSetting('platform_id'))savePlatformSetting('platform_id',randomUUID());
const defaultSubdomain=id=>'org-'+id.slice(0,8);
const reservedPaths=new Set('api admin ai announcement assets calendar directory documents events forms gallery images library login notifications organization people projects proposals public reports review-board settings share sharing tasks volunteers brand organizations console.mjs'.split(' '));
const organizationSubdomain=org=>org.settings.path_prefix||(!reservedPaths.has(org.settings.subdomain)&&org.settings.subdomain)||defaultSubdomain(org.id);
const accessMode=()=>platformSetting('access_mode')||(baseDomain()?'domain':'ports');
const organizationPathField="COALESCE(NULLIF(json_extract(settings,'$.path_prefix'),''),NULLIF(json_extract(settings,'$.subdomain'),''),'org-'||substr(id,1,8))";
db.exec('CREATE INDEX IF NOT EXISTS organization_path ON organizations('+organizationPathField+')');
const publicOrigin=org=>accessMode()==='domain'&&baseDomain()?'https://'+baseDomain()+'/'+organizationSubdomain(org):org.settings.access_url||null;
const channelStore={db,one,query,run,seal,unseal,organizations,find,fail};
const channels=channelRegistry({...channelStore,record,baseDomain,publicOrigin});
const wechatCallback=sharedWechat({...channelStore,internal,service:channels.service});
const runtime=organizationRuntime(root,stateDir,origin,channels.resolve,record);
function fail(status,message){throw Object.assign(new Error(message),{status});}
const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
const federation=deploymentFederation({id:platformSetting('platform_id'),query,one,run,seal,unseal,fail,uuid,record});
function organization(id){
  const result=uuid(id)?find(id):null;
  if(!result)fail(404,'组织不存在');
  return result;
}
const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&timingSafeEqual(createHash('sha256').update(a).digest(),createHash('sha256').update(b).digest());
const sessions=new Map(),attempts=[];
const locks=new Map();
async function serial(key,fn){
  const previous=locks.get(key)||Promise.resolve();
  const work=previous.catch(()=>{}).then(fn);
  locks.set(key,work);
  try{return await work;}finally{if(locks.get(key)===work)locks.delete(key);}
}

const loginImageLimit=3*1024**2;
async function normalizeLogin(body,prior){
  const previous=prior?.login||{},incoming=body.login||{};
  const defaults={title:'欢迎回来',description:'登录组织运营工作台',image_mode:'default'};
  const {title,description,image_mode}={...defaults,...previous,...incoming};
  if(typeof title!=='string'||title.trim().length>60||typeof description!=='string'||description.trim().length>160)
    fail(400,'登录页标题最多 60 字，说明最多 160 字');
  if(!['default','custom','none'].includes(image_mode))fail(400,'请选择有效的登录页主图');
  const login={title:title.trim()||defaults.title,description:description.trim()||defaults.description,image_mode};
  const login_image_data=body.login_image_data??prior?.login_image_data;
  if(body.login_image_data==null&&login_image_data&&previous.mime==='image/jpeg'&&previous.digest)
    return {login:{...login,mime:previous.mime,digest:previous.digest},login_image_data};
  if(!login_image_data&&image_mode!=='custom')return {login,login_image_data:''};
  if(typeof login_image_data!=='string'||!login_image_data||login_image_data.length>loginImageLimit*4/3)
    fail(400,'请上传不超过 3 MiB 的 PNG、JPG 或 WebP 主图');
  const image=Buffer.from(login_image_data,'base64');
  if(image.toString('base64')!==login_image_data)fail(400,'登录页主图数据无效');
  const mime=image.length>=33&&image.toString('hex',0,8)==='89504e470d0a1a0a'&&image.toString('ascii',12,16)==='IHDR'?'image/png':
    image.length>=4&&image.toString('hex',0,3)==='ffd8ff'&&image.toString('hex',image.length-2)==='ffd9'?'image/jpeg':
    image.length>=16&&image.toString('ascii',0,4)==='RIFF'&&image.toString('ascii',8,12)==='WEBP'?'image/webp':null;
  if(!mime)fail(400,'登录页主图必须为 PNG、JPG 或 WebP');
  const converted=await loginJpeg(image).catch(()=>fail(400,'无法读取这张主图，请上传有效的 PNG、JPG 或 WebP 图片'));
  if(converted.bytes.length>loginImageLimit)fail(400,'压缩后的主图仍超过 3 MiB，请缩小尺寸后上传');
  return {login:{...login,mime:converted.mime,digest:converted.digest},login_image_data:converted.bytes.toString('base64')};
}

async function normalize(body,prior){
  if('plugins' in body||'plugin_preferences' in body)fail(400,'请通过功能开关配置组织');
  const name=typeof body.name==='string'?body.name.trim():prior?.name;
  if(!name||name.length>80||/[\x00-\x1f]/.test(name))fail(400,'请输入 1 至 80 字的组织名称');
  const domainInput=body.domain===undefined?prior?.domain??'':body.domain;
  const domain=domainInput===''?'':organizationHostname(typeof domainInput==='string'?domainInput.trim().replace(/\.$/,''):null);
  if(domain===null)fail(400,'请输入完整的子域名，例如 training.example.org');
  const rawSubdomain=body.path_prefix??body.subdomain??prior?.path_prefix??prior?.subdomain??'';
  let access_url='';
  const supplied=body.access_url??prior?.access_url??'';
  if(supplied){
    try{
      const url=new URL(supplied);
      if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.pathname!=='/'||url.search||url.hash)throw new Error();
      access_url=url.origin;
    }catch{fail(400,'请输入内网穿透提供的 HTTP 或 HTTPS 根地址');}
  }
  const subdomain=typeof rawSubdomain==='string'?rawSubdomain.trim().toLowerCase():null;
  if(subdomain===null||subdomain&&(!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(subdomain)||reservedPaths.has(subdomain)))
    fail(400,'组织路径使用未占用的字母、数字或中划线，例如 training');
  const quota_mib=body.quota_mib??prior?.quota_bytes/1024**2;
  const max_upload_mib=body.max_upload_mib??prior?.max_upload_mib;
  if(!Number.isInteger(quota_mib)||quota_mib<1||quota_mib>1024**3)fail(400,'请输入有效的容量额度');
  if(!Number.isInteger(max_upload_mib)||max_upload_mib<1||max_upload_mib>Math.min(2048,quota_mib))fail(400,'单次上传上限应在 1 至 2048 MiB 之间，且不得超过组织额度');
  const workspace_mode=body.workspace_mode??prior?.workspace_mode??'three_level';
  if(!['two_level','three_level'].includes(workspace_mode))fail(400,'请选择工作台层级');
  let permission_tiers;
  try{permission_tiers=permissionCatalog.normalizeTiers(body.permission_tiers??prior?.permission_tiers??permissionCatalog.tierIds);}
  catch(problem){fail(400,problem.message);}
  const task_card_mode=body.task_card_mode??prior?.task_card_mode??'full';
  if(!['full','simple'].includes(task_card_mode))fail(400,'请选择任务卡片模式');
  const features={};
  for(const [feature,enabled] of Object.entries(assembly.managedDefaults)){
    const value=body.features?.[feature]??prior?.features[feature]??enabled;
    if(typeof value!=='boolean')fail(400,'功能开关无效');
    features[feature]=value;
  }
  const logo_data=body.logo_data??prior?.logo_data??'';
  if(typeof logo_data!=='string'||logo_data.length>700000)fail(400,'请上传不大于 500 KB 的 PNG 标志');
  if(logo_data){
    const logo=Buffer.from(logo_data,'base64');
    if(logo.length<33||logo.length>512000||logo.toString('hex',0,8)!=='89504e470d0a1a0a'||logo.toString('ascii',12,16)!=='IHDR'||
      !logo.readUInt32BE(16)||!logo.readUInt32BE(20)||logo.readUInt32BE(16)>2048||logo.readUInt32BE(20)>2048)
      fail(400,'标志需为尺寸不超过 2048 × 2048 的 PNG 图片');
  }
  let aiUrl;
  try{aiUrl=new URL(body.ai?.base_url??prior?.ai.base_url??'https://api.openai.com/v1');}catch{fail(400,'模型接口地址无效');}
  if(!['http:','https:'].includes(aiUrl.protocol)||aiUrl.username||aiUrl.password||aiUrl.hash||aiUrl.search)
    fail(400,'请输入不含凭据或查询参数的 HTTP(S) 地址');
  const model=body.ai?.model??prior?.ai.model??'gpt-4o-mini';
  if(typeof model!=='string'||!model.trim()||model.length>200)fail(400,'请输入有效的模型名');
  let permissions;
  try{permissions=body.permissions===undefined?prior?.permissions??{}:permissionCatalog.normalizePermissions(body.permissions);}
  catch(problem){fail(400,problem.message);}
  return {name,domain,path_prefix:subdomain,access_url,announcement:prior?.announcement,permissions,permission_tiers,quota_bytes:quota_mib*1024**2,max_upload_mib,workspace_mode,task_card_mode,features,logo_data,
    ...await normalizeLogin(body,prior),ai:{base_url:aiUrl.href.replace(/\/$/,''),model:model.trim()}};
}

function publicOrg(org){
  const {logo_data,login_image_data,...settings}=org.settings;
  return {id:org.id,revision:org.revision,enabled:!!org.enabled,...runtime.status(org),
    url:runtime.webAddress(org),api_port:org.api_port,web_port:org.web_port,
    logo:!!logo_data,has_key:!!readSecrets(org).ai_key,...settings,path_prefix:organizationSubdomain(org),base_domain:baseDomain(),access_mode:accessMode(),site_url:publicOrigin(org)};
}

function assertUniqueDomain(settings,organizationId){
  const subdomain=organizationSubdomain({id:organizationId,settings});
  if(organizations().some(org=>org.id!==organizationId&&organizationSubdomain(org)===subdomain))
    fail(409,'该组织路径已被使用');
  if(settings.access_url&&organizations().some(org=>org.id!==organizationId&&org.settings.access_url===settings.access_url))
    fail(409,'该端口访问地址已绑定其他组织');
}

function setBaseDomain(value,mode){
  if(mode!==undefined&&!['ports','domain'].includes(mode))fail(400,'请选择访问模式');
  const name=typeof value==='string'?value.trim().toLowerCase().replace(/\.$/,''):null;
  if(name===null||name&&!organizationHostname(name))fail(400,'请输入服务器主域名，例如 example.org');
  if(mode==='domain'&&!name)fail(400,'服务器模式需要填写主域名');
  const access_mode=mode||(name?'domain':'ports');
  savePlatformSetting('access_mode',access_mode);
  savePlatformSetting('base_domain',name);
  record('server_domain_configured',null,{base_domain:name});
  return {base_domain:name,access_mode};
}

function portFree(candidate){
  return new Promise(resolve=>{
    const probe=createSocket().once('error',()=>resolve(false));
    probe.listen(candidate,'127.0.0.1',()=>probe.close(()=>resolve(true)));
  });
}
async function unusedPort(excluded=[]){
  const occupied=new Set([...organizations().flatMap(org=>[org.api_port,org.web_port]),port,gatewayPort,...excluded]);
  for(let i=0;i<100;i++){
    const candidate=randomInt(45000,49000);
    if(occupied.has(candidate))continue;
    if(await portFree(candidate))return candidate;
  }
  fail(503,'未找到可用的本地端口');
}

async function serverOverview(){
  const disk=await statfs(stateDir).catch(()=>null);
  const build=await readFile(path.join(root,'apps/web/.next/BUILD_ID'),'utf8').catch(()=>null);
  const data=organizations().map(org=>({id:org.id,name:org.settings.name,enabled:!!org.enabled,phase:runtime.phase(org),
    api_port:org.api_port,web_port:org.web_port,url:runtime.webAddress(org),site_url:publicOrigin(org),path_prefix:organizationSubdomain(org)}));
  return {platform_uptime:Math.floor(process.uptime()),
    memory_bytes:totalmem(),free_memory_bytes:freemem(),
    disk_bytes:disk?disk.blocks*disk.bsize:null,free_disk_bytes:disk?disk.bavail*disk.bsize:null,
    build_id:build?.trim()||null,gateway_port:gateway.address()?.port??null,admin_port:port,base_domain:baseDomain(),access_mode:accessMode(),
    platform_id:federation.id,peers:federation.overview(),organizations:data};
}

async function internal(org,request){
  if(runtime.phase(org)!=='running')fail(503,'对方组织服务暂不可用');
  let response;
  try{
    response=await fetch(runtime.apiAddress(org)+'/api/internal/deployment',{
      method:'POST',headers:{'content-type':'application/json','x-organization-bridge':readSecrets(org).bridge},
      body:JSON.stringify(request),signal:AbortSignal.timeout(10000),redirect:'error',
    });
  }catch{fail(503,'组织服务连接超时');}
  const data=await response.json().catch(()=>({}));
  if(!response.ok)fail(response.status>=500?503:response.status,response.status>=500?'组织服务暂不可用':data.message||'组织操作失败');
  return data;
}

const eventLinkCode=id=>createHmac('sha256',key).update('activity-share-link:'+id).digest('hex').slice(0,48);
const sharing=deploymentSharing({query,one,run,find,organization,internal,record,serial,uuid,fail,eventLinkCode,publicOrigin,federation});
const grantSummary=sharing.summary;

async function broker(req,body){
  const source=organization(body.organization);
  if(!same(req.headers['x-organization-bridge'],readSecrets(source).bridge))fail(403,'组织服务身份无效');
  if(!source.enabled)fail(403,'组织服务已停用');
  const actor=body.actor,request=body.request;
  if(!request||typeof request!=='object'||Array.isArray(request))fail(400,'共享请求无效');
  if(request.action==='public_project'&&!actor)return sharing.publicView(source,request);
  if(request.action==='event_link_status'&&!actor)return sharing.eventLinkStatus(source,request);
  if(!uuid(actor?.id)||typeof actor.name!=='string'||typeof actor.role!=='string')fail(400,'共享请求无效');
  return sharing.handle(source,actor,request);
}

async function createOrg(body){
  const defaults=assembly.newOrganizationDefaults;
  const settings=await normalize({...body,workspace_mode:body.workspace_mode??defaults.workspace_mode,
    task_card_mode:body.task_card_mode??defaults.task_card_mode,features:{...defaults.features,...body.features}});
  const id=randomUUID();
  assertUniqueDomain(settings,id);
  const secrets={bridge:secret(),jwt:secret(),bootstrap:secret(),activation:secret(24),ai_key:''};
  const apiPort=await unusedPort(),webPort=await unusedPort([apiPort]);
  const org={id,settings,api_port:apiPort,web_port:webPort,revision:1,enabled:1,secrets:seal(id,secrets)};
  await runtime.apply(org);
  run('INSERT INTO organizations(id,api_port,web_port,settings,secrets,enabled,revision) VALUES(?,?,?,?,?,?,?)',id,apiPort,webPort,JSON.stringify(settings),org.secrets,1,1);
  record('organization_created',id,{revision:1});
  runtime.start(org);
  return {...publicOrg(org),activation_code:secrets.activation};
}

async function configure(org,body){
  if(body.revision!==org.revision)fail(409,'组织配置已更新，请刷新后重试');
  const settings=await normalize(body,org.settings),secrets=readSecrets(org);
  if(body.permissions!==undefined)fail(403,'请在组织内的管理设置中修改权限');
  assertUniqueDomain(settings,org.id);
  if(body.api_key!==undefined&&(typeof body.api_key!=='string'||body.api_key.length>8192))fail(400,'API key 无效');
  if(body.clear_api_key===true)secrets.ai_key='';
  else if(body.api_key?.trim())secrets.ai_key=body.api_key.trim();
  const next={...org,settings,secrets:seal(org.id,secrets),revision:org.revision+1};
  const aiChanged=(body.clear_api_key===true||!!body.api_key?.trim()||JSON.stringify(org.settings.ai)!==JSON.stringify(settings.ai));
  if(org.enabled&&aiChanged)await runtime.stop(org);
  try{
    await runtime.apply(next);
    run('UPDATE organizations SET settings=?,secrets=?,revision=? WHERE id=?',JSON.stringify(settings),next.secrets,next.revision,org.id);
  }catch(error){
    await runtime.apply(org);
    if(org.enabled&&aiChanged)runtime.start(org);
    throw error;
  }
  if(org.enabled&&aiChanged)runtime.start(next);
  record('organization_configured',org.id,{revision:next.revision,model_changed:aiChanged});
  return publicOrg(next);
}

async function notificationSettings(org,method,body){
  const current=find(org.id);
  if(method==='GET')return channels.information(current,runtime.phase(current)==='running');
  return channels.assign(current,body,runtime);
}

function activateBackup(org,dataSlot,backup){
  const secrets={...readSecrets(org),activation:secret(24),jwt:secret()};
  db.exec('BEGIN IMMEDIATE');
  try{
    run('UPDATE organizations SET secrets=?,data_slot=?,revision=revision+1 WHERE id=?',seal(org.id,secrets),dataSlot,org.id);
    record('backup_restored',org.id,{backup,previous_data_slot:org.data_slot});
    db.exec('COMMIT');
  }catch(error){db.exec('ROLLBACK');throw error;}
  return {restored:true,activation_code:secrets.activation};
}

async function adminRoute(method,url,body){
  if(url.pathname==='/api/notification-extensions/preview'&&method==='POST')return channels.extensions.preview(body.file);
  if(url.pathname==='/api/notification-extensions'&&method==='POST')
    return serial('configuration',()=>channels.extensions.install(body,runtime));
  if(url.pathname.startsWith('/api/notification-extensions/')&&method==='DELETE')
    return serial('configuration',()=>channels.extensions.uninstall(url.pathname.slice('/api/notification-extensions/'.length),Number(url.searchParams.get('version'))));
  if(url.pathname==='/api/notification-profiles/templates'&&method==='POST')return channels.templates(body);
  const channelPath=/^\/api\/notification-profiles(?:\/([a-z0-9-]{1,80}))?$/.exec(url.pathname);
  if(channelPath)return serial('configuration',async()=>{
    const id=channelPath[1];
    if(!id&&method==='GET')return channels.list();
    if(!id&&method==='POST'||id&&['PATCH','DELETE'].includes(method))
      return channels.change(method,id,method==='DELETE'?{version:Number(url.searchParams.get('version'))}:body,runtime);
    fail(405,'渠道操作不支持');
  });
  if(url.pathname==='/api/organization-defaults'&&method==='GET')
    return {...assembly.newOrganizationDefaults,base_domain:baseDomain(),access_mode:accessMode()};
  if(url.pathname==='/api/organizations'){
    if(method==='GET')return organizations().map(publicOrg);
    if(method==='POST')return serial('configuration',()=>createOrg(body));
  }
  if(url.pathname==='/api/server'&&method==='GET')return serverOverview();
  if(url.pathname==='/api/server/domain'&&method==='PATCH')return serial('configuration',()=>setBaseDomain(body.base_domain,body.access_mode));
  if(url.pathname==='/api/server/peers'&&method==='POST')return federation.configure(body);
  const peerRoute=/^\/api\/server\/peers\/([a-f0-9-]{36})(\/test)?$/i.exec(url.pathname);
  if(peerRoute){
    if(method==='DELETE'&&!peerRoute[2])return federation.remove(peerRoute[1]);
    if(method==='POST'&&peerRoute[2]){
      const result=await federation.call(peerRoute[1],{action:'ping'});
      if(result.id!==peerRoute[1]||result.protocol!==1)fail(409,'对端服务器标识不匹配');
      return {connected:true};
    }
  }
  if(url.pathname==='/api/audit'&&method==='GET'){
    const before=Number(url.searchParams.get('before'))||Number.MAX_SAFE_INTEGER;
    if(!Number.isSafeInteger(before)||before<1)fail(400,'分页无效');
    return query('SELECT id,at,action,organization,detail FROM audit WHERE id<? ORDER BY id DESC LIMIT 25',before)
      .map(row=>({...row,detail:JSON.parse(row.detail),organization_name:row.organization?find(row.organization)?.settings.name:null}));
  }
  if(url.pathname==='/api/grants'&&method==='GET')return query('SELECT * FROM grants ORDER BY rowid DESC LIMIT 100').map(grantSummary);
  const route=/^\/api\/organizations\/([^/]+)(?:\/(configure|lifecycle|stats|audit|usage|models|logs|workdays|permissions|notification-channels|notification-deliveries|notification-channel-check))?$/.exec(url.pathname);
  if(!route)fail(404,'接口不存在');
  const [,id,action]=route;
  return serial(id,async()=>{
    const org=organization(id);
    if(method==='GET'&&!action)return publicOrg(org);
    if(method==='PATCH'&&action==='configure')return serial('configuration',()=>configure(find(org.id),body));
    if(action==='notification-channels'&&['GET','PATCH'].includes(method))return serial('configuration',()=>notificationSettings(find(org.id),method,body));
    if(action==='notification-deliveries'&&method==='GET')return internal(org,{action});
    if(action==='notification-channel-check'&&method==='POST')return internal(org,{action,channel:body.channel});
    if(method==='GET'&&action==='permissions'){
      const running=runtime.phase(org)==='running';
      return {rules:org.settings.permissions??{},groups:permissionCatalog.permissionGroups,running,
        departments:running?await internal(org,{action:'permission-departments'}):[]};
    }
    if(method==='GET'&&['stats','audit','usage','workdays'].includes(action))return internal(org,{action});
    if(method==='POST'&&action==='workdays'){
      const entry={day:body.day,is_workday:body.is_workday};
      const result=await internal(org,{...entry,action:'set_workday'});
      record('workday_configured',id,entry);
      return result;
    }
    if(method==='GET'&&action==='logs')return {log:await runtime.inspect(org,url.searchParams.get('service'))};
    if(method==='POST'&&action==='lifecycle'){
      transfers.assertIdle(org.id);
      if(body.action==='reset_activation'){
        if((await internal(org,{action:'stats'})).activated)fail(409,'该组织的初始管理员已激活');
        await runtime.stop(org);
        const secrets={...readSecrets(org),activation:secret(24)};
        const sealed=seal(id,secrets);
        run('UPDATE organizations SET secrets=?,revision=revision+1 WHERE id=?',sealed,id);
        runtime.start({...org,secrets:sealed});
        record('activation_rotated',id);
        return {activation_code:secrets.activation};
      }
      if(!['start','stop','restart'].includes(body.action))fail(400,'服务操作无效');
      if(body.action!=='start')await runtime.stop(org);
      const enabled=Number(body.action!=='stop');
      if(enabled){await runtime.apply(org);}
      run('UPDATE organizations SET enabled=? WHERE id=?',enabled,id);
      if(enabled)runtime.start({...org,enabled});
      record('runtime_'+body.action,id);
      return publicOrg({...org,enabled});
    }
    if(method==='GET'&&action==='models'){
      const apiKey=readSecrets(org).ai_key;
      if(!apiKey)fail(409,'请先保存 AI 密钥');
      try{
        const response=await fetch(org.settings.ai.base_url+'/models',{headers:{authorization:'Bearer '+apiKey},
          redirect:'error',signal:AbortSignal.timeout(12000)});
        const data=response.ok?await response.json():null;
        if(!Array.isArray(data?.data))throw new Error();
        return {models:data.data.map(item=>item.id).filter(id=>typeof id==='string').sort().slice(0,500)};
      }catch{fail(502,'模型列表获取失败，请检查接口地址和密钥');}
    }
    fail(404,'接口不存在');
  });
}

const files={
  '/':['deployment.html','text/html; charset=utf-8'],
  '/console.css':['deployment.css','text/css; charset=utf-8'],
  ...Object.fromEntries(['simple','full',...notificationCatalog.keys].map(name=>
    ['/guide-'+name+'.png',['guide-assets/'+name+'.png','image/png']])),
  '/notification-extensions.md':['guide-assets/notification-extensions.md','text/markdown; charset=utf-8'],
  '/extension-ui.mjs':['deployment-extension-ui.mjs','text/javascript; charset=utf-8'],
  ...Object.fromEntries(['pushover','bark'].map(name=>['/notice-example-'+name+'.json',
    ['../packages/notification-channels/examples/'+name+'.json','application/json; charset=utf-8']])),
  '/channels.mjs':['deployment-channel-ui.mjs','text/javascript; charset=utf-8'],
  '/guides.mjs':['deployment-guides.mjs','text/javascript; charset=utf-8'],
  '/backup-ui.mjs':['deployment-backup-ui.mjs','text/javascript; charset=utf-8'],
  '/backup-directory.mjs':['backup-directory.mjs','text/javascript; charset=utf-8'],
  '/console.mjs':['deployment-ui.mjs','text/javascript; charset=utf-8'],
};
const pages=new Map(await Promise.all(Object.entries(files).map(async([route,[file,type]])=>
  [route,{type,data:await readFile(new URL('./'+file,import.meta.url))}])));
async function jsonBody(req,maxBytes=850000){
  let bytes=0;
  const chunks=[];
  for await(const chunk of req){
    bytes+=chunk.length;
    if(bytes>maxBytes)fail(413,'请求过大');
    chunks.push(chunk);
  }
  if(!bytes)return {};
  try{
    const body=JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if(!body||typeof body!=='object'||Array.isArray(body))throw new Error();
    return body;
  }catch{fail(400,'请求格式无效');}
}
function write(res,status,body){
  res.writeHead(status,{'content-type':'application/json; charset=utf-8'});
  res.end(JSON.stringify(body));
}
function verifyPassword(password){
  const now=Date.now();
  while(attempts.length&&attempts[0]<now-60000)attempts.shift();
  if(attempts.length>=8)fail(429,'尝试次数过多，请稍后重试');
  const [salt,expected]=one('SELECT hash FROM owner WHERE id=1').hash.split('.');
  if(typeof password!=='string'||password.length>256||!timingSafeEqual(hash(password,salt),Buffer.from(expected,'hex'))){
    attempts.push(now);fail(401,'平台管理员密码错误');
  }
}
const updateRoute=platformUpdates({stateDir,verifyPassword,record,jsonBody});
const transfers=await organizationTransfers({key,organization,organizations,runtime,serial,verifyPassword,record,jsonBody,activate:activateBackup});
const server=createServer(async(req,res)=>{
  res.setHeader('cache-control','no-store');
  res.setHeader('x-content-type-options','nosniff');
  res.setHeader('content-security-policy',"default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
  res.setHeader('referrer-policy','no-referrer');
  try{
    if(!req.url?.startsWith('/')||req.url.startsWith('//')||req.url.includes('\\'))fail(400,'请求地址无效');
    const url=new URL(req.url,origin),method=req.method;
    if(url.origin!==origin)fail(403,'请求地址无效');
    if(method==='GET'&&url.pathname==='/__deployment-build'&&req.headers.host==='127.0.0.1:'+port)return write(res,200,runningBuild);
    const pagePath=/^\/organizations\/[a-f0-9-]{36}(?:\/[a-z-]+)?\/?$/i.test(url.pathname)?'/':url.pathname;
    if(method==='GET'&&pages.has(pagePath)){
      const file=pages.get(pagePath);
      res.writeHead(200,{'content-type':file.type}).end(file.data);
      return;
    }
    if(method==='POST'&&url.pathname==='/api/broker')return write(res,200,await broker(req,await jsonBody(req)));
    if(req.headers.origin){
      let source;
      try{source=new URL(req.headers.origin);}catch{fail(403,'请求来源无效');}
      const hosts=[req.headers.host,req.headers['x-forwarded-host']].map(value=>String(value||'').toLowerCase());
      if(!['https:','http:'].includes(source.protocol)||source.origin!==req.headers.origin||!hosts.includes(source.host.toLowerCase()))
        fail(403,'请求来源无效');
    }
    if(method==='POST'&&url.pathname==='/api/login'){
      verifyPassword((await jsonBody(req)).password);
      const token=secret(),now=Date.now();
      for(const [id,expires] of sessions)if(expires<=now)sessions.delete(id);
      sessions.set(token,now+8*3600000);
      record('platform_login');
      return write(res,200,{token});
    }
    const token=req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
    if(!token||(sessions.get(token)||0)<=Date.now())fail(401,'请登录部署管理平台');
    if(method==='POST'&&url.pathname==='/api/logout'){
      sessions.delete(token);
      return write(res,200,{ok:true});
    }
    if(await transfers.route(req,res,url,token))return;
    if(url.pathname==='/api/server/updates'||url.pathname.startsWith('/api/server/updates/')){
      const result=await updateRoute(req,url);
      return write(res,method==='POST'?202:200,result);
    }
    const maxBytes=method==='PATCH'&&/^\/api\/organizations\/[a-f0-9-]{36}\/configure$/i.test(url.pathname)?loginImageLimit*4/3+850000:undefined;
    write(res,200,await adminRoute(method,url,['POST','PATCH'].includes(method)?await jsonBody(req,maxBytes):{}));
  }catch(error){
    if(!error.status)console.error('部署平台请求失败',error.code||error.name);
    if(!res.headersSent)write(res,error.status||500,{message:error.status?error.message:'部署平台操作失败，请查看本地服务状态'});
  }
});
const routeOrganization=tenantGateway(runtime,(req,url,parts)=>{
  if(accessMode()!=='domain'||!baseDomain()||hostnameFromHost(req.headers.host)!==baseDomain())return null;
  const prefix=parts[0];
  if(!prefix||!url.pathname.startsWith('/'+prefix+'/')&&url.pathname!=='/'+prefix)return null;
  const org=parsed(one('SELECT * FROM organizations WHERE '+organizationPathField+'=?',prefix)??one("SELECT * FROM organizations WHERE 'org-'||substr(id,1,8)=?",prefix));
  return org&&organizationSubdomain(org)===prefix?{org,prefix:'/'+prefix}:null;
});
const gateway=createServer(async(req,res)=>{
  const callback=sharedCallback.exec(req.url?.split('?')[0]);
  if(callback){
    const timeout=setTimeout(()=>req.destroy(),12000);
    try{return await wechatCallback(req,res,callback[1]);}
    catch(problem){return gatewayError(res,problem.status||403,'公众号回调未通过校验');}
    finally{clearTimeout(timeout);}
  }
  if(req.url?.split('?')[0]!==federationPath){
    // All organization paths use the same immutable Next build assets.
    if(req.method==='GET'&&/^\/_next\/static\/[\w./%-]+(?:\?.*)?$/.test(req.url??'')&&
      hostnameFromHost(req.headers.host)===baseDomain()&&accessMode()==='domain'&&!req.url.includes('..')&&!/%(?:2e|2f|5c)/i.test(req.url)){
      try{return forward(req,res,await runtime.frontendAddress(),req.url,false);}
      catch{return gatewayError(res,503,'共享前端暂不可用');}
    }
    return routeOrganization(req,res);
  }
  res.setHeader('cache-control','no-store');res.setHeader('x-content-type-options','nosniff');
  const timeout=setTimeout(()=>req.destroy(),15000);
  timeout.unref();
  try{
    const domain=baseDomain();
    const authority=req.headers.host;
    if(req.method!=='POST'||(authority!=='127.0.0.1:'+gateway.address().port&&(!domain||hostnameFromHost(authority)!==domain)))
      fail(404,'接口不存在');
    write(res,200,await federation.accept(req,sharing.fromPeer));
  }catch(error){
    if(!error.status)console.error('服务器间共享失败',error.code||error.name);
    if(!res.headersSent&&!res.destroyed)write(res,error.status||500,{message:error.status?error.message:'服务器间共享暂不可用'});
  }finally{clearTimeout(timeout);}
});
gateway.headersTimeout=15000;
gateway.requestTimeout=0;
gateway.listen(gatewayPort,'127.0.0.1');
await new Promise((resolve,reject)=>{gateway.once('listening',resolve);gateway.once('error',reject);});
server.on('error',error=>{console.error('部署平台无法监听端口',error.code);gateway.close();process.exitCode=1;});
server.listen(port,'127.0.0.1',()=>{
  console.log('组织部署管理平台 '+origin);
  console.log('组织域名入口 http://127.0.0.1:'+gateway.address().port);
  if(process.platform==='win32'&&process.argv.includes('--open-browser'))
    execFile('rundll32.exe',['url.dll,FileProtocolHandler',origin],{windowsHide:true},error=>{
      if(error)console.error('无法自动打开浏览器，请手动访问 '+origin);
    });
  for(const org of organizations())if(org.enabled)void serial(org.id,async()=>{
    await runtime.apply(org);
    runtime.start(org);
  }).catch(error=>{record('runtime_failed',org.id,{service:'settings'});console.error('无法载入组织配置',error.status?error.message:error.code||error.name);});
});
// A candidate is committed only after its own web build and enabled organizations respond.
if(process.connected&&process.env.ORG_OS_SUPERVISED==='1'){
  process.on('disconnect',()=>void shutdown());
  process.on('message',message=>{
    if(message?.kind==='stop')void shutdown();
    if(message?.kind==='result')record('update_'+message.result,null,{id:message.id,source:message.source});
  });
  if(process.env.ORG_OS_PROBE==='1')server.once('listening',async()=>{
    try{
      await runtime.frontendAddress();
      while(!stopping){
        const phases=organizations().filter(org=>org.enabled).map(org=>runtime.phase(org));
        if(phases.includes('failed'))throw new Error('组织启动失败');
        if(phases.every(phase=>phase==='running')&&gateway.listening){
          process.send({kind:'healthy',source:runningBuild.source});
          return;
        }
        await new Promise(resolve=>setTimeout(resolve,500));
      }
    }catch{if(!stopping&&process.connected)process.send({kind:'unhealthy'});}
  });
}
let stopping=false;
async function shutdown(){
  if(stopping)return;
  stopping=true;clearInterval(restartWatcher);
  server.close();
  gateway.close();
  gateway.closeAllConnections();
  await Promise.allSettled(organizations().map(org=>runtime.stop(org)));
  await runtime.stopFrontend();
  db.close();
  instanceLock.close();
  await atomicWrite(path.join(stateDir,'restart-complete'),runningBuild.instance).catch(()=>{});
  if(process.connected&&process.env.ORG_OS_SUPERVISED==='1')
    return process.send({kind:'stopped'},()=>process.exit(0));
  process.exit(0);
}
scheduleMaintenance(stateDir);
const restartWatcher=setInterval(async()=>{
  const command=await readFile(path.join(stateDir,'restart-request'),'utf8').catch(()=>null);
  if(command?.trim()===runningBuild.instance)void shutdown();
},500);
restartWatcher.unref();
for(const signal of ['SIGINT','SIGTERM'])process.once(signal,shutdown);
