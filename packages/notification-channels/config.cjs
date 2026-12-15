const {isExtension}=require('./extension.cjs');
const kinds={
 assignment:'任务负责人变更',review_pending:'待审核',review_result:'审核结果',
 event_approaching:'活动开始提醒',key_deadline:'关键事项待处理',event_followup:'活动后续待处理',
 push_deadline:'推送截止提醒',reminder:'任务处理提醒',
};
const channels={wechat_subscription:'微信公众号订阅通知',wechat_service:'微信服务号模板消息',email:'邮件',webhook:'第三方通知 API'};
const keys=Object.keys(channels);
const own=(value,key)=>Object.hasOwn(value??{},key);
const invalid=message=>{throw new Error(message);};
function text(value,max,name,preserveSpaces=false){
 if(typeof value!=='string'||value.length>max||/[\u0000-\u001f\u007f]/.test(value))invalid(name+'格式无效');
 return preserveSpaces?value:value.trim();
}
function https(value,name,originOnly=false){
 const raw=text(value,1600,name);
 if(!raw)return '';
 try{
  const url=new URL(raw);
  if(url.protocol==='https:'&&!url.username&&!url.password&&(!originOnly||/^\/(?:[a-z0-9-]{1,63}\/?)*$/.test(url.pathname)&&!url.search&&!url.hash))
   return originOnly?url.origin+url.pathname.replace(/\/$/,''):url.href;
 }catch{}
 invalid(name+'应填写 HTTPS '+(originOnly?'站点地址':'链接'));
}
function templates(value){
 if(!value||typeof value!=='object'||Array.isArray(value))invalid('模板配置应为对象');
 return Object.fromEntries(Object.entries(value).map(([kind,row])=>{
  if(!own(kinds,kind)||!row||typeof row!=='object'||!/^[\w-]{8,160}$/.test(row.id||''))
   invalid('模板编号或通知类型无效');
  const fields=Object.entries(row.fields??{});
  if(!fields.length||fields.length>20||fields.some(([key,value])=>!(/^[A-Za-z][\w]{0,31}$/.test(key))||
   typeof value!=='string'||value.length<1||value.length>80||value.startsWith('$')&&!['$kind','$date','$time','$organization'].includes(value)))
   invalid('请填写模板的字段映射');
  return [kind,{id:row.id,fields:Object.fromEntries(fields),reusable:row.reusable===true}];
 }));
}
function normalize(value,prior={},origin='',profileOnly=false){
 if(!value||typeof value!=='object'||Array.isArray(value))invalid('通知配置无效');
 const public_origin=https(value.public_origin??prior.public_origin??origin,'组织访问地址',true);
 const config={public_origin,prefix:text(value.prefix??prior.prefix??'',18,'通知前缀',true),suffix:text(value.suffix??prior.suffix??'',18,'通知后缀',true),channels:{},routes:{default:[],by_kind:{}},active_since:prior.active_since??new Date().toISOString()};
 for(const key of keys){
  const input={...prior.channels?.[key],...value.channels?.[key]};
  const enabled=input.enabled??false;
  if(typeof enabled!=='boolean')invalid('渠道开关无效');
  const field=(name,max,label)=>text(input[name]??'',max,label);
  const secret=(name,max,label)=>text(input[name]||prior.channels?.[key]?.[name]||'',max,label);
  if(key.startsWith('wechat_')){
   const row={enabled,app_id:field('app_id',64,'AppID'),app_secret:secret('app_secret',128,'AppSecret'),
    token:secret('token',32,'回调 Token'),encoding_aes_key:secret('encoding_aes_key',43,'EncodingAESKey'),
    display_name:field('display_name',80,'公众号名称'),follow_qr_url:https(input.follow_qr_url??'','关注二维码'),
    subscription_url:https(input.subscription_url??'','订阅授权链接'),templates:templates(input.templates??{})};
   if(enabled&&(!/^wx[0-9a-f]{16}$/i.test(row.app_id)||!/^\w{16,128}$/.test(row.app_secret)||
    !/^[A-Za-z0-9]{3,32}$/.test(row.token)||!(/^[A-Za-z0-9+/]{43}$/.test(row.encoding_aes_key))||
    (!profileOnly&&!public_origin)||!Object.keys(row.templates).length||key==='wechat_subscription'&&!row.subscription_url))
    invalid(channels[key]+'需要完整的公众号凭证、'+(profileOnly?'':'HTTPS 组织地址、')+'模板'+(key==='wechat_subscription'?'和订阅授权链接':''));
   config.channels[key]=row;
  }else if(key==='email'){
   const port=Number(input.port??465),secure=input.secure??true;
   const row={enabled,host:field('host',253,'SMTP 主机'),port,secure,user:field('user',254,'SMTP 用户名'),
    password:secret('password',256,'SMTP 密码'),from:field('from',254,'发件邮箱'),name:field('name',80,'发件人名称')};
   if(!Number.isInteger(port)||port<1||port>65535||typeof secure!=='boolean')invalid('SMTP 端口或加密方式无效');
   if(enabled&&(!/^[a-z0-9.-]+$/i.test(row.host)||!validEmail(row.from)||!row.user||!row.password))invalid('请填写 SMTP 主机、发件邮箱与登录凭证');
   config.channels[key]=row;
  }else{
   const row={enabled,url:https(input.url??'','第三方接口'),secret:secret('secret',256,'签名密钥'),
    bearer:secret('bearer',512,'接口令牌'),guide:field('guide',500,'绑定说明'),name:field('name',80,'服务名称')};
   if(enabled&&(!row.url||row.secret.length<24))invalid('第三方接口需要 HTTPS 地址和至少 24 个字符的签名密钥');
   config.channels[key]=row;
  }
 }
 if(config.channels.wechat_service.enabled&&config.channels.wechat_subscription.enabled&&
  config.channels.wechat_service.app_id===config.channels.wechat_subscription.app_id)invalid('同一个 AppID 请配置为一种微信发送方式');
 // Only the deployment registry supplies configured extension profiles.
 for(const [type,channel] of Object.entries(value.channels||{})){
  if(isExtension(type))config.channels[type]={enabled:channel.enabled===true};
 }
 const available=Object.keys(config.channels);
 const routeList=list=>{
  if(!Array.isArray(list)||list.length>available.length||list.some(id=>!available.includes(id)))invalid('选择的通知渠道无效');
  const result=[...new Set(list)];
  if(result.some(id=>!config.channels[id].enabled))invalid('请先启用选中的通知渠道');
  return result;
 };
 const routes=value.routes??prior.routes??{};
 config.routes.default=routeList(routes.default??[]);
 const byKind=routes.by_kind??{};
 if(typeof byKind!=='object'||Array.isArray(byKind)||Object.keys(byKind).some(kind=>!own(kinds,kind)))invalid('通知类型无效');
 config.routes.by_kind=Object.fromEntries(Object.entries(byKind).map(([kind,list])=>[kind,routeList(list)]));
 return config;
}
function validEmail(value){
 return typeof value==='string'&&value.length<=254&&/^[A-Za-z0-9!#$%&'*+/=?^_`{|}~.-]+@[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?\.[A-Za-z]{2,63}$/.test(value);
}
const secretFields={wechat_service:['app_secret','token','encoding_aes_key'],wechat_subscription:['app_secret','token','encoding_aes_key'],email:['password'],webhook:['secret','bearer']};
function publicConfig(config){
 const result=structuredClone(config);
 for(const [channel,fields] of Object.entries(secretFields)){
  const record=result.channels[channel];
  for(const field of fields){record['has_'+field]=!!record[field];delete record[field];}
 }
 for(const [type,row] of Object.entries(result.channels)){
  if(isExtension(type))result.channels[type]={enabled:row.enabled,name:row.name,guide:row.guide,has_secret:!!row.secret};
 }
 return result;
}
module.exports={kinds,channels,keys,normalize,validEmail,publicConfig};
