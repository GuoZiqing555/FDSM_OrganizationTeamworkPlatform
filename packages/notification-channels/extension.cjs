// A notification extension describes two JSON requests. No uploaded code is loaded.
const types=/^ext_[a-z][a-z0-9-]{1,39}$/;
const isExtension=type=>typeof type==='string'&&types.test(type);
const bad=message=>{throw new Error(message);};
const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const field=key=>typeof key==='string'&&/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(key)&&!['constructor','prototype'].includes(key);
function fields(obj,names,label){
 if(!plain(obj)||Object.keys(obj).some(k=>!names.includes(k)))bad(label+'包含不支持的字段');
}
function text(value,size,label){
 if(typeof value!=='string'||!value.trim()||value.length>size||/[\x00-\x1f\x7f]/.test(value))bad('请检查'+label);
 return value.trim();
}
function validateEndpoint(value){
 const raw=text(value,500,'接口地址');
 let url;
 try{url=new URL(raw);}catch{bad('请填写完整的 HTTPS 接口地址');}
 const host=url.hostname;
 if(url.protocol!=='https:'||url.port||url.username||url.password||/[?#@\\{}]/.test(raw)||
    !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host)||
    /\.(localhost|local|internal|home|lan|arpa)$/.test(host))
   bad('接口必须使用固定的公网 HTTPS 域名和标准端口，不能包含账号、参数或占位符');
 return url.href;
}
function checkTemplate(body,verification){
 const label=verification?'确认码请求':'通知请求';
 if(!plain(body))bad(label+'必须是 JSON 对象');
 const allowed=verification?['recipient','code','id']:['recipient','title','url','id','kind'];
 const used=new Set();
 let count=0;
 function check(value,depth){
  if(++count>100||depth>6)bad(label+'结构过于复杂');
  if(plain(value)){
   for(const [key,v] of Object.entries(value)){
    if(!field(key))bad(label+'中有无效字段名');
    check(v,depth+1);
   }
  }else if(Array.isArray(value)){
   for(const v of value)check(v,depth+1);
  }else if(typeof value==='string'){
   if(value.length>2000)bad(label+'的单项文字不能超过 2000 字符');
   const rest=value.replace(/\{\{(\w+)\}\}/g,(_,name)=>{
    if(!allowed.includes(name))bad(label+'支持的变量为 '+allowed.join('、'));
    used.add(name);return '';
   });
   if(/[{}]/.test(rest))bad(label+'的占位符格式不正确');
  }else if(value!==null&&typeof value!=='boolean'&&!Number.isFinite(value))bad(label+'包含无效的值');
 }
 check(body,0);
 for(const name of ['recipient',verification?'code':'title'])if(!used.has(name))bad(label+'缺少 {{'+name+'}}');
 return [...used];
}
function parseExtension(file){
 if(typeof file!=='string'||Buffer.byteLength(file)>32768)bad('请选择不超过 32 KB 的 JSON 通知插件');
 let data;
 try{data=JSON.parse(file.replace(/^\uFEFF/,''));}catch{bad('插件文件不是有效的 JSON');}
 fields(data,['format','id','version','name','endpoint','admin_guide','guide','recipient_label','auth','verification','notification','success'],'插件');
 if(data.format!=='org-os-notification-v1')bad('请选择 Org OS 通知插件 v1 格式的文件');
 const {id,version,auth,verification,notification,success}=data;
 if(typeof id!=='string'||!isExtension('ext_'+id))bad('插件 ID 需要 2 至 40 位小写字母、数字或短横线，以字母开头');
 if(!Number.isSafeInteger(version)||version<1)bad('插件版本应为正整数');
 fields(auth,['type','field'],'认证配置');
 if(!['none','bearer','header','body'].includes(auth.type))bad('请检查认证方式');
 if(auth.type==='header'){
  if(typeof auth.field!=='string'||!/^(?:X-[a-z0-9-]{1,48}|Api-Key)$/i.test(auth.field)||/^x-(?:forwarded|real-ip|http-method|original-url|rewrite-url)/i.test(auth.field))
   bad('请使用专用的 X- 或 Api-Key 认证请求头');
 }else if(auth.type==='body'){
  if(!field(auth.field))bad('请指定请求体中的凭证字段');
 }else if(auth.field!==undefined)bad('当前认证方式不需要字段名');
 if(success!==undefined){
  fields(success,['field','equals'],'成功条件');
  if(!field(success.field)||!['string','number','boolean'].includes(typeof success.equals)||
     typeof success.equals==='number'&&!Number.isFinite(success.equals))bad('请检查返回结果的字段名和预期值');
 }
 checkTemplate(verification,true);
 checkTemplate(notification,false);
 if(auth.type==='body'&&[verification,notification].some(body=>Object.hasOwn(body,auth.field)))bad('凭证字段由系统填写，请从请求模板移除');
 return {id,version,format:data.format,name:text(data.name,48,'插件名称'),endpoint:validateEndpoint(data.endpoint),
  admin_guide:text(data.admin_guide,600,'管理员说明'),guide:text(data.guide,500,'成员绑定说明'),
  recipient_label:text(data.recipient_label??'接收编号',24,'接收编号名称'),auth,verification,notification,
  ...(success?{success}:{})};
}
function configureExtension(manifest,input,prior){
 const secret=manifest.auth.type==='none'?'':text(input.secret||prior?.secret,1024,'渠道凭证');
 if(secret&&!/^[\x20-\x7e]+$/.test(secret))bad('渠道凭证只能包含可打印的英文字符');
 return {enabled:true,secret,name:text(input.name??prior?.name??manifest.name,80,'服务名称'),
  guide:text(input.guide??prior?.guide??manifest.guide,500,'绑定说明')};
}
function requestParts({manifest,secret},values){
 const {auth}=manifest;
 const headers={'Content-Type':'application/json','Idempotency-Key':values.id};
 const source=values.code?manifest.verification:manifest.notification;
 function map(item){
  if(Array.isArray(item))return item.map(map);
  if(plain(item))return Object.fromEntries(Object.entries(item).map(([k,v])=>[k,map(v)]));
  if(typeof item==='string')return item.replace(/\{\{(\w+)\}\}/g,(_,k)=>values[k]??'');
  return item;
 }
 const body=map(source);
 if(auth.type==='body')body[auth.field]=secret;
 if(auth.type==='bearer')headers.Authorization='Bearer '+secret;
 if(auth.type==='header')headers[auth.field]=secret;
 return {headers,body:JSON.stringify(body)};
}
module.exports={parseExtension,configureExtension,isExtension,requestParts};
