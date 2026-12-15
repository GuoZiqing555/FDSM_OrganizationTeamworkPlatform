import {randomUUID,createHmac} from 'node:crypto';
import contract from '../packages/notification-channels/extension.cjs';
import {extensionRegistry} from './deployment-extensions.mjs';
import {wechatScope} from './deployment-wechat.mjs';
import catalog from '../packages/notification-channels/config.cjs';

const encryptedKey=id=>'notification-profile:'+id;
const wechat=type=>type.startsWith('wechat_');
const allKinds=Object.keys(catalog.kinds);
const active=config=>!!config&&(config.routes.default.length||Object.values(config.routes.by_kind).some(list=>list.length));

export function channelRegistry({db,one,query,run,seal,unseal,organizations,find,fail,record,baseDomain,publicOrigin}){
 db.exec(`CREATE TABLE IF NOT EXISTS notification_profiles (
   id TEXT PRIMARY KEY, type TEXT NOT NULL, version INTEGER NOT NULL, payload TEXT NOT NULL
 )`);
 const read=org=>unseal(org.id,org.secrets);
 const unpack=row=>row&&({id:row.id,type:row.type,version:row.version,...unseal(encryptedKey(row.id),row.payload)});
 const profile=id=>typeof id==='string'&&unpack(one('SELECT * FROM notification_profiles WHERE id=?',id));
 const rows=()=>query('SELECT * FROM notification_profiles ORDER BY rowid').map(unpack);
 const write=({id,type,version,channel,name})=>run('INSERT OR REPLACE INTO notification_profiles VALUES(?,?,?,?)',
  id,type,version,seal(encryptedKey(id),{channel,name}));
 const users=id=>organizations().filter(o=>Object.values(read(o).channel_refs||{}).includes(id));
 const normalize=(input,prior,profileOnly=false)=>{
  try{return catalog.normalize(input,prior,'',profileOnly);}catch(e){fail(400,e.message);}
 };
 function transaction(fn){
  db.exec('BEGIN IMMEDIATE');
  try{fn();db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}
 }

 const extensions=extensionRegistry({db,one,query,run,seal,unseal,organizations,find,fail,record,transaction});

 function resolve(org,stored=read(org),replacement){
  const config=stored.notifications;
  if(!config)return stored;
  for(const type of Object.keys(config.channels)){
   const id=stored.channel_refs?.[type];
   if(!id){config.channels[type]={enabled:false};continue;}
   const source=replacement?.id===id?replacement:profile(id);
   if(!source||source.type!==type)throw Error('缺少通知渠道配置');
   config.channels[type]={...source.channel,enabled:config.channels[type].enabled};
   if(contract.isExtension(type)){
    const manifest=extensions.get(type);
    if(!manifest)throw Error('缺少通知插件');
    const binding_key=createHmac('sha256',Buffer.from(source.channel.binding_key,'hex')).update(org.id).digest('hex');
    Object.assign(config.channels[type],{manifest,profile_id:id,binding_key});
   }
   if(type==='wechat_service')config.channels[type].shared_scope=wechatScope(org.id);
  }
  const origin=publicOrigin(org);
  if(origin?.startsWith('https://'))config.public_origin=origin;
  return stored;
 }

 function list(full=true){
  const members=organizations().map(o=>({name:o.settings.name,id:o.id,refs:read(o).channel_refs||{}}));
  const installed=extensions.list();
  if(!full){
   for(const [type,m] of Object.entries(installed)){
    const {id,name,version,auth,recipient_label,guide,admin_guide}=m;
    installed[type]={id,name,version,auth,recipient_label,guide,admin_guide,endpoint:new URL(m.endpoint).origin};
   }
  }
  const channels={...catalog.channels,...Object.fromEntries(Object.entries(installed).map(([type,m])=>[type,m.name]))};
  return {channels,extensions:installed,kinds:catalog.kinds,base:baseDomain()?'https://'+baseDomain():'',
   profiles:rows().map(({id,name,type,version,channel})=>{
    const linked=members.filter(o=>o.refs[type]===id);
    const entry={id,name,type,version,exclusive:type==='wechat_subscription',
     enabled:channel.enabled,organizations:linked.map(o=>({id:o.id,name:o.name}))};
    if(full){
     const safe=catalog.publicConfig({channels:{...catalog.normalize({}).channels,[type]:channel}});
     entry.config=safe.channels[type];
    }
    return entry;
   })};
 }

 function information(org,running){
  const stored=read(org),config=resolve(org).notifications||catalog.normalize({});
  const origin=publicOrigin(org)||'';
  return {...list(false),revision:org.revision,origin,running,
   refs:stored.channel_refs||{},public_origin:config.public_origin||origin,
   enabled:Object.keys(config.channels).filter(type=>config.channels[type].enabled),
   prefix:config.prefix||'',suffix:config.suffix||'',routes:config.routes};
 }
 function assertVersion(entry,version){
  if(!entry)fail(404,'渠道已不存在，请刷新');
  if(entry.version!==version)fail(409,'渠道已更新，请刷新后再试');
 }

 async function change(method,id,body,runtime){
  const old=id?profile(id):null;
  if(id)assertVersion(old,body.version);
  const linked=id?users(id):[];
  if(method==='DELETE'){
   if(linked.length)fail(409,'请先在以下组织取消选用这个渠道 '+linked.map(o=>o.settings.name).join('、'));
   run('DELETE FROM notification_profiles WHERE id=?',id);
   record('notification_profile_deleted',null,{id,type:old.type});
   return {deleted:true};
  }
  const type=old?.type||body.type;
  if((!catalog.keys.includes(type)&&!contract.isExtension(type))||body.type!==type)fail(400,'请选择渠道类型');
  const name=typeof body.name==='string'?body.name.trim():'';
  if(!name||name.length>100)fail(400,'请填写渠道名称，最多 100 字');
  if(rows().some(row=>row.id!==id&&row.name===name))fail(409,'这个渠道名称已有使用，请换一个名称');
  const input={...body.config,enabled:true};
  if(old&&type==='email'&&(input.host??old.channel.host)!==old.channel.host&&!input.password)
    fail(400,'更改邮件服务器时请重新填写授权码');
  if(old&&type==='webhook'&&(input.url??old.channel.url)!==old.channel.url&&(!input.secret||old.channel.bearer&&!input.bearer))
    fail(400,'更改投递地址时请重新填写签名密钥和已有令牌');
  if(type==='webhook'&&input.clear_bearer)input.bearer='';
  if(wechat(type)&&input.template){
   input.templates=Object.fromEntries(allKinds.map(kind=>[kind,input.template]));
  }
  const prior=old?{channels:{[type]:{...old.channel,...(input.clear_bearer?{bearer:''}:{})}}}:undefined;
  // Only the channel is stored. The public origin always comes from the organization.
  const channel=contract.isExtension(type)?extensions.configure(type,input,old?.channel,body.extension_version):
   normalize({channels:{[type]:input}},prior,true).channels[type];
  if(wechat(type)){
   if(old?.channel.app_id&&old.channel.app_id!==channel.app_id)fail(400,'更换公众号请新建一个渠道，保留原有绑定');
   if(!/^wx[0-9a-f]{16}$/.test(channel.app_id))fail(400,'请核对公众号 AppID');
   if(rows().some(row=>row.id!==id&&row.channel.app_id===channel.app_id))fail(409,'这个公众号已在渠道库中，请直接选用');
  }
  const next={id:id||randomUUID(),type,name,version:(old?.version||0)+1,channel};
  const prepared=linked.map(org=>{
   const stored=read(org);
   if(type==='wechat_service')stored.shared_service=channel.app_id;
   return {...org,secrets:seal(org.id,stored)};
  });
  transaction(()=>{
   write(next);
   for(const org of prepared)run('UPDATE organizations SET secrets=?,revision=revision+1 WHERE id=?',org.secrets,org.id);
  });
  const pending=[];
  for(const org of prepared){
   try{await runtime.apply(find(org.id));}catch{pending.push(org.settings.name);}
  }
  record('notification_profile_saved',null,{type,id:next.id,count:linked.length,pending});
  return {id:next.id,version:next.version,pending};
 }

 async function assign(org,body,runtime){
  if(body.revision!==org.revision)fail(409,'组织配置已更新，请刷新后重试');
  if(!Array.isArray(body.selections)||body.selections.length>catalog.keys.length+Object.keys(extensions.list()).length)fail(400,'请选择渠道库里的接收方式');
  const stored=read(org),previous=stored.notifications,refs={},channels={},order=[];
  const oldService=stored.shared_service;
  stored.shared_service='';
  for(const selection of body.selections){
   const entry=profile(selection?.id);
   assertVersion(entry,selection?.version);
   const {id,type,channel}=entry;
   if(!channel.enabled)fail(400,'请先补全渠道配置');
   if(refs[type])fail(400,'每类渠道请选择一个');
   if(type==='wechat_subscription'&&users(id).some(o=>o.id!==org.id))fail(409,'此公众号使用独立回调，已由其他组织选用');
   refs[type]=id;channels[type]={...channel,enabled:true};order.push(type);
   if(type==='wechat_service')stored.shared_service=channel.app_id;
  }
  const origin=publicOrigin(org);
  const public_origin=origin?.startsWith('https://')?origin:body.public_origin||'';
  const events=body.events;
  if(!Array.isArray(events)||events.some(kind=>!Object.hasOwn(catalog.kinds,kind)))fail(400,'请选择要通知的事项');
  const by_kind=Object.fromEntries(allKinds.filter(kind=>!events.includes(kind)).map(kind=>[kind,[]]));
  const config=normalize({public_origin,channels,routes:{default:events.length?order:[],by_kind},
    prefix:body.prefix??'',suffix:body.suffix??''});
  if(active(previous))config.active_since=previous.active_since;
  stored.channel_refs=refs;
  stored.notifications={...config,channels:Object.fromEntries(Object.keys(config.channels).map(type=>[type,{enabled:!!refs[type]}]))};
  const next={...org,revision:org.revision+1,secrets:seal(org.id,stored)};
  try{
   await runtime.apply(next);
   transaction(()=>{
    run('UPDATE organizations SET secrets=?,revision=? WHERE id=?',next.secrets,next.revision,org.id);
    if(oldService!==stored.shared_service)run('DELETE FROM wechat_events WHERE org=?',org.id);
   });
  }catch(error){await runtime.apply(org,resolve(org).notifications||catalog.normalize({}));throw error;}
  record('notification_channels_configured',org.id,{channels:order,events});
  return {revision:next.revision};
 }
 async function templates(body){
  const old=body.id?profile(body.id):null;
  if(body.id)assertVersion(old,body.version);
  if(!['wechat_service','wechat_subscription'].includes(body.type)||old&&old.type!==body.type)fail(400,'请选择微信渠道');
  const appid=body.app_id,secret=body.app_secret||old?.channel.app_secret;
  if(old&&appid!==old.channel.app_id||!/^wx[0-9a-f]{16}$/.test(appid)||!secret)fail(400,'请先填写 AppID 和 AppSecret');
  const subscription=body.type==='wechat_subscription';
  let result;
  try{
   const call=async(path,options)=>{
    const response=await fetch('https://api.weixin.qq.com'+path,{...options,redirect:'error',signal:AbortSignal.timeout(7000)});
    if(!response.ok)throw Error();
    return response.json();
   };
   const token=await call('/cgi-bin/stable_token',{method:'POST',headers:{'Content-Type':'application/json'},
     body:JSON.stringify({grant_type:'client_credential',appid,secret,force_refresh:false})});
   if(!token.access_token)throw Error();
   result=await call((subscription?'/wxaapi/newtmpl/gettemplate':'/cgi-bin/template/get_all_private_template')+
     '?access_token='+encodeURIComponent(token.access_token));
  }catch{fail(400,'暂时无法读取模板，请检查凭证、网络和公众号 IP 白名单');}
  const available=subscription?result?.data:result?.template_list;
  if(!Array.isArray(available))fail(400,'未能读取模板，请检查公众号的接口权限');
  return available.map(item=>({id:subscription?item.priTmplId:item.template_id,title:item.title,
   reusable:subscription&&item.type===3,fields:[...String(item.content||'').matchAll(/([^\n{}]*?)\{\{([a-zA-Z]\w*)\.DATA\}\}/g)]
    .map(([,label,key])=>({label:label.trim(),key}))}));
 }
 const service=app=>rows().find(row=>row.type==='wechat_service'&&row.channel.app_id===app)?.channel;
 return {resolve,information,assign,change,list,templates,service,extensions};
}
