// Platform profiles contain the connection. Organizations only select and order them.
import {extensionUI} from './extension-ui.mjs';
const endpoint='notification-profiles';
const wechat=type=>type.startsWith('wechat_');
const guidance={
 email:[
  ['准备发件邮箱','邮箱设置','SMTP 服务','已开启','登录用于发送提醒的邮箱，在服务设置里打开 SMTP。按邮箱服务商的要求申请独立授权码，妥善保存。'],
  ['填写服务器','发信服务器','465 · TLS','587 · STARTTLS','从邮箱服务商的 SMTP 说明复制主机名、端口和加密方式。两个组合是常见示例，请以服务商给出的配对为准。'],
  ['核对发件人','登录用户名','授权码','发件地址','用户名通常是完整邮箱地址。发件地址应是该账号获准使用的地址。发件人名称会显示在成员的收件箱里。'],
  ['试收一封邮件','账号设置','绑定邮箱','六位确认码','保存后到组织选用此渠道。用测试账号绑定邮箱，检查收件箱和垃圾邮件。']
 ],
 webhook:[
  ['确认服务支持','通知服务','HTTPS 接口','接收编号','向服务提供方索取可接收 JSON POST 请求的地址和用户接收编号的查询路径。普通群聊机器人链接无法直接接收个人验证码。'],
  ['设置身份校验','接口设置','签名密钥','可选令牌','两端使用同一份至少 24 字符的随机密钥。仅在服务方要求时填写 Bearer 令牌。不要把密钥或令牌写进成员指引。'],
  ['填写绑定指引','个人设置','接收编号','确认码','服务需要按 recipient 投递 binding_verification 的 code 和 notification 的 title、url。将获取个人编号的准确位置写在「成员如何找到编号」里。'],
  ['联调与确认','原始请求体','签名验证','2xx 回应','服务端用 HMAC-SHA256 对 X-Notice-Timestamp、英文句点和原始请求体拼接后的内容签名，与 X-Notice-Signature 中 sha256= 后的十六进制值核对。使用 Idempotency-Key 去重。']
 ]
};
function wechatSteps(subscription){
 return [
  ['核对公众号权限','微信公众平台',subscription?'订阅通知':'模板消息','我的模板',subscription?
   '请先确认账号已获得订阅通知权限，并准备由你们运营的微信授权页面。一次性订阅授权用完后需要重新授权。':
   '请在服务号后台确认已开通模板消息权限，选用与组织提醒用途一致的模板。多个组织可以选用同一个服务号。'],
  ['取得开发凭证','开发设置','AppID','AppSecret','以公众号管理员身份打开对应账号的开发设置。AppID 用于识别账号，AppSecret 用于调用接口。请复制该账号的凭证，把服务器出口 IP 加入白名单。重置密钥会影响其他正在使用它的系统。'],
  ['准备回调参数','消息推送配置','Token','EncodingAESKey','Token 用于校验消息来源，请设置 3 至 32 位英文字母或数字。EncodingAESKey 是 43 位消息加解密密钥，可在微信侧生成。请把同一组参数填到两边，先在这里保存渠道。'],
  ['设置消息推送','回调 URL','Token','安全模式 · XML',subscription?
   '组织选用后，复制组织页面显示的回调地址。使用同一 Token 和 EncodingAESKey，开启安全模式和 XML 消息。订阅回调按公众号授权，这类渠道只连接一个组织。':
   '复制渠道库里显示的共享回调地址。在微信的消息推送配置中填写同一个 Token 和 EncodingAESKey，使用安全模式和 XML。回调应经公网 HTTPS 转到总后台的组织网关。切换前确认旧回调不再使用。'],
  ['选择一份通知模板','读取微信模板','通知名称','通知时间','点击「读取微信模板」，选择模板后核对字段。文字字段可显示通知事项或组织名，日期和时间字段选择对应格式。请按审核通过的用途填写，所有勾选事项共用这一份映射。'],
  ['试一遍绑定','账号设置','关注公众号','确认绑定',subscription?
   '公众号名称会显示给成员。订阅授权页需要包含本公众号的订阅组件，系统会为它生成二维码。也可以把公众号后台下载的关注码托管在可访问的 HTTPS 地址，再填写图片链接。请用测试账号走一遍关注、发送指令和订阅。':
   '填写成员能认出的公众号名称。若账号有带参数二维码权限，成员会直接看到五分钟有效的绑定码。也可以提供公众号后台下载并托管的关注二维码图片链接，方便成员关注后发送个人指令。']
 ];
}

export function notificationUI({node,button,heading,group,dialog,content,request,using,alertNode,copy,refresh,openLibrary}){
 const box=(cls,...children)=>node('div',{class:cls},...children);
 const p=text=>node('p',{},text);
 const field=(name,control)=>node('label',{},name,control);
 const input=(value='',type='text',more={})=>node('input',{value,type,...more});
 const check=(text,checked=false)=>{
  const control=input('','checkbox');control.checked=checked;
  return node('label',{class:'notification-check'},control,text);
 };
 const option=(value,name)=>node('option',{value},name);
 function help(type,title){
  const steps=guidance[type]||wechatSteps(type==='wechat_subscription');
  const sample=node('figure',{class:'provider-example'},
   node('figcaption',{},'后台填写示例 · 请使用自己的参数'),
   node('img',{src:'/guide-'+type+'.png',alt:title+'的连接配置表单示例'}));
  dialog(title+' · 提示',sample,
   ...steps.map(([heading,a,b,c,body],i)=>node('section',{class:'provider-step'},
    node('h3',{},(i+1)+'　'+heading),
    box('provider-diagram',...([a,b,c].flatMap((label,index)=>[
     ...(index?[node('span',{'aria-hidden':true},'→')]:[]),node('b',{},label)]))),p(body))),
   ...(wechat(type)?[node('a',{target:'_blank',rel:'noreferrer',href:'https://mp.weixin.qq.com/'},'打开微信公众平台 ↗')]:[]));
 }
 const plugins=extensionUI({node,button,group,dialog,request,using,alertNode,library,edit});
 const tips=(type,data)=>data.extensions[type]?plugins.tips(data.extensions[type]):button('提示',()=>help(type,data.channels[type]));
 const sharedPath=(base,app)=>(base||'')+'/api/wechat/shared/'+app;

 function library(data,message=''){
  const {channels,profiles,base}=data;
  const error=alertNode();
  const options=Object.entries(channels).map(([type,title])=>box('list-row',
   box('identity',node('strong',{},title),p({
    wechat_service:'一套凭证，多组织共用同一服务号。',wechat_subscription:'成员授权后接收，使用独立组织回调。',
    email:'使用组织邮箱发送提醒和确认码。',webhook:'对接支持个人投递的外部服务。'
   }[type]||'通知插件 · '+new URL(data.extensions[type].endpoint).hostname)),box('actions',tips(type,data),button('新建',()=>edit(data,type)))));
  const add=()=>dialog('选择渠道类型',...options.map(el=>{
   const create=el.querySelector('button:last-child');
   create.onclick=()=>el.closest('dialog')?.close();
   return el;
  }));
  const entries=profiles.map(entry=>{
   const {id,type,name,config,organizations,version}=entry;
   const list=organizations.map(o=>o.name).join('、');
   const remove=button('删除',event=>void using(event.currentTarget,error,async()=>{
    if(list)throw Error('请先在以下组织取消选用「'+name+'」　'+list);
    if(!confirm('删除「'+name+'」和它的连接配置？'))return;
    await request(endpoint+'/'+id+'?version='+version,'DELETE');
    await refresh();
   }));
   return box('channel-entry',
    box('list-row',box('identity',node('strong',{},name),p(channels[type]+' · '+(entry.enabled?'已配置':'待补全')+' · '+(list?'已选用　'+list:'暂无组织选用'))),
     box('actions',tips(type,data),button('配置',()=>edit(data,type,entry)),remove)),
    ...(type==='wechat_service'?[box('callback-line',p(base?'共享回调地址':'共享回调路径，请加上公网 HTTPS 网关域名'),copy(sharedPath(base,config.app_id)))]:[]));
  });
  content.replaceChildren(heading('通知渠道',button('上传通知插件',plugins.upload),button('新建渠道',add,true)),error,
   ...(message?[node('p',{role:'status'},message)]:[]),
   group('全站渠道库',...(entries.length?entries:[node('p',{class:'empty'},'还没有渠道。先在下方选择一种方式，保存后即可在各组织选用。')])),
   plugins.installed(data),
   group('添加接收方式',...Object.entries(channels).filter(([type])=>!data.extensions[type]).map(([type,title])=>box('list-row',
    node('strong',{},title),box('actions',tips(type,data),button('新建'+title,()=>edit(data,type)))))));
 }

 function edit(data,type,entry){
  const title=data.channels[type],extension=data.extensions[type],subscription=type==='wechat_subscription';
  const saved=entry?.config||{},controls={};
  const section=box('notification-fields');
  const name=input(entry?.name||'','text',{required:'',maxlength:100,placeholder:'方便管理员识别的名称'});
  function add(key,label,kind='text',required=true,attrs={}){
   const prior=saved['has_'+key],value=saved[key]??'';
   const control=input(value,kind,{required:required&&!prior?'':undefined,autocomplete:kind==='password'?'new-password':'off',
    ...(prior?{placeholder:'已保存，留空沿用'}:{}),...attrs});
   section.append(field(label,control));
   controls[key]=control;
   return control;
  }
  const more=box('channel-extra'),error=alertNode();
  const action=node('button',{type:'submit',class:'primary'},'保存渠道');
  const form=node('form',{class:'notification-config profile-editor'},group('基本信息',
    box('notification-fields',field('渠道名称',name),box('channel-summary',title))),group('连接配置',section),more,
    error,box('actions',action,button('取消',()=>library(data))));
  let readMore=()=>({});
  if(extension){
   const m=extension;
   section.append(box('extension-info',node('strong',{},'发送至 '+m.endpoint),p(m.admin_guide)));
   if(!entry)name.value=m.name;
   add('name','成员看到的服务名称','text',true,{maxlength:80}).value=saved.name??m.name;
   if(m.auth.type!=='none')add('secret','渠道凭证','password',true,{maxlength:1024});
   const guide=node('textarea',{required:'',rows:3,maxlength:500});
   guide.value=saved.guide??m.guide;
   const guideField=field('成员如何找到'+m.recipient_label,guide);
   guideField.className='extension-info';section.append(guideField);
   controls.guide=guide;
  }else if(type==='email'){
   add('host','SMTP 主机');const port=add('port','端口','number',true,{min:1,max:65535});
   const tls=node('select',{},option('tls','TLS'),option('start','STARTTLS'));
   tls.value=saved.secure===false?'start':'tls';
   port.value=saved.port||465;
   tls.onchange=()=>{if(['465','587'].includes(port.value))port.value=tls.value==='tls'?465:587;};
   section.append(field('加密连接',tls));
   add('user','登录用户名');add('password','授权码或密码','password');add('from','发件邮箱','email');add('name','发件人名称（选填）','text',false);
   readMore=()=>({secure:tls.value==='tls'});
  }else if(type==='webhook'){
   add('name','成员看到的服务名称');add('url','HTTPS 接口地址','url');
   add('secret','签名密钥','password',true,{minlength:24});add('bearer','Bearer 令牌（选填）','password',false);
   add('guide','成员如何找到编号','text',true,{maxlength:500});
   if(saved.has_bearer){
    const clear=check('移除已保存的令牌');section.append(clear);
    readMore=()=>({clear_bearer:clear.firstChild.checked});
   }
  }else{
   const app=add('app_id','AppID','text',true,{pattern:'wx[0-9a-f]{16}',readonly:saved.app_id?'':undefined});
   const secret=add('app_secret','AppSecret','password');
   add('token','回调 Token','password');add('encoding_aes_key','EncodingAESKey','password');
   add('display_name','公众号名称');add('follow_qr_url','关注二维码图片链接（选填）','url',false);
   if(subscription)add('subscription_url','订阅授权页地址','url');
   const old=Object.values(saved.templates||{}),different=new Set(old.map(row=>JSON.stringify(row))).size>1;
   const initial=old[0],useOne=different?check('改用一份通用模板，替换原有映射'):null;
   const templateId=input(initial?.id||'','text',{required:'',maxlength:160});
   const reusable=check('微信已确认此模板支持长期订阅',!!initial?.reusable);
   const list=box('template-fields'),options=node('select',{'aria-label':'已读取的模板'});
   options.hidden=true;
   function addRow(key='',value='$kind',caption=''){
    const code=input(key,'text',{required:'',placeholder:'微信字段名',pattern:'[A-Za-z][A-Za-z0-9_]{0,31}','aria-label':'微信字段名'});
    const source=node('select',{'aria-label':'显示内容'},option('$kind','通知事项'),option('$organization','组织名称'),option('$date','日期'),option('$time','日期和时间'),option('fixed','固定文字'));
    const fixed=input('','text',{'aria-label':'固定文字',maxlength:80});
    source.value=value.startsWith('$')?value:'fixed';fixed.value=source.value==='fixed'?value:'';
    source.onchange=()=>{fixed.hidden=fixed.disabled=source.value!=='fixed';fixed.required=!fixed.disabled;};source.onchange();
    const row=box('template-field',field(caption||'字段名',code),field('显示内容',source),fixed,button('移除',()=>row.remove()));
    list.append(row);
   }
   for(const [key,value] of Object.entries(initial?.fields||{}))addRow(key,value);
   if(!initial)addRow();
   const pick=button('读取微信模板',e=>void using(e.currentTarget,error,async()=>{
    const result=await request(endpoint+'/templates','POST',{type,id:entry?.id,version:entry?.version,app_id:app.value,app_secret:secret.value});
    if(!result.length)throw Error('公众号中还没有模板，请先在微信后台添加。');
    options.replaceChildren(option('','选择公众号里的模板'),...result.map((item,i)=>option(i,item.title||item.id)));
    options.hidden=false;
    options.onchange=()=>{
     if(!options.value)return;
     const row=result[Number(options.value)];templateId.value=row.id;reusable.firstChild.checked=row.reusable;
     list.replaceChildren();
     for(const {key,label} of row.fields)addRow(key,/^time/.test(key)?'$time':/^date/.test(key)?'$date':/组织|单位/.test(label)?'$organization':'$kind',label);
     if(!row.fields.length)addRow();
    };
   }));
   const mapping=node('fieldset',{class:'channel-stack'},box('actions',pick,options),field('微信模板 ID',templateId),
    list,box('actions',button('添加字段',()=>addRow())),...(subscription?[reusable]:[]));
   if(useOne){mapping.disabled=mapping.hidden=true;useOne.firstChild.onchange=()=>{mapping.disabled=mapping.hidden=!useOne.firstChild.checked;};}
   const hint=p('选择一份通用提醒模板，核对一次字段。组织只需勾选要发送的事项。');
   more.append(group('消息模板',box('channel-stack',hint,...(useOne?[p('原有多份模板会保留。'),useOne]:[]),mapping)));
   readMore=()=>{
    if(mapping.disabled)return {};
    const fields={};
    for(const row of list.children){
     const [code,fixed]=row.querySelectorAll('input'),source=row.querySelector('select').value;
     if(Object.hasOwn(fields,code.value))throw Error('字段名不能重复');
     fields[code.value]=source==='fixed'?fixed.value:source;
    }
    if(!Object.keys(fields).length)throw Error('请至少添加一个微信字段');
    return {template:{id:templateId.value.trim(),fields,reusable:subscription&&reusable.firstChild.checked}};
   };
  }
  form.onsubmit=e=>{
   e.preventDefault();
   void using(action,error,async()=>{
    if(entry?.organizations.length&&!confirm('修改将同步到 '+entry.organizations.map(o=>o.name).join('、')+'。继续保存？'))return;
    const config=Object.fromEntries(Object.entries(controls).map(([key,el])=>[key,el.value.trim()]));
    const result=await request(endpoint+(entry?'/'+entry.id:''),entry?'PATCH':'POST',
     {type,extension_version:extension?.version,version:entry?.version,name:name.value.trim(),config:{...config,...readMore()}});
    library(await request(endpoint),result.pending.length?'已保存，以下组织需重新加载配置　'+result.pending.join('、'):'渠道已保存。进入组织的「通知渠道」即可选用。');
   });
  };
  content.replaceChildren(heading(entry?'配置渠道':'新建渠道',tips(type,data)),form);
  name.focus();
 }

 function organization(org,data,reload){
  const {profiles,refs,channels,kinds,routes}=data;
  const origin=input(data.public_origin?.startsWith('https://')?data.public_origin:'','url',{placeholder:'https://'});
  if(data.origin?.startsWith('https://')){origin.value=data.origin;origin.readOnly=true;}
  const ordered=[...new Set([...routes.default,...data.enabled,...Object.keys(channels)])];
  const pickers=box('channel-stack');
  const address=field('本组织的 HTTPS 地址',origin);
  const callback=box('channel-callback');
  function update(){
   const selections=[...pickers.querySelectorAll('select')].map(node=>profiles.find(p=>p.id===node.value)).filter(Boolean);
   origin.required=selections.some(p=>wechat(p.type));
   callback.replaceChildren();
   for(const entry of selections.filter(p=>wechat(p.type))){
    const {type}=entry;
    if(entry.exclusive&&origin.value.startsWith('https://'))callback.append(p('请在微信后台设置本组织的回调地址'),copy(origin.value.replace(/\/$/,'')+'/api/wechat/official/'+type+'/callback'));
    const test=button('检查已保存的接入',e=>void using(e.currentTarget,error,async()=>{
     const result=await request('organizations/'+org.id+'/notification-channel-check','POST',{channel:type});
     message.textContent=result.ok?'已读取公众号模板，接入检查通过。':result.reason||'请核对微信配置';
    }));
    if(data.running&&refs[type]===entry.id)callback.append(box('actions',node('strong',{},entry.name),test));
   }
   address.hidden=!selections.length;
   return selections;
  }
  const message=node('p',{role:'status'}),error=alertNode();
  for(const type of ordered){
   const choices=profiles.filter(row=>row.type===type);
   if(!choices.length)continue;
   const select=node('select',{},option('','不使用'));
   for(const item of choices){
    const reserved=item.exclusive&&item.organizations.some(o=>o.id!==org.id);
    const opt=option(item.id,item.name+(reserved?'（已由其他组织选用）':!item.enabled?'（待补全）':''));
    opt.disabled=reserved||!item.enabled;select.append(opt);
   }
   select.value=data.enabled.includes(type)?refs[type]||'':'';
   select.onchange=update;
   const row=box('channel-pick',field(channels[type],select),button('优先使用',()=>{pickers.prepend(row);update();}),tips(type,data));
   pickers.append(row);
  }
  origin.onchange=update;update();
  const existing=Object.keys(refs).length>0;
  const toggles=Object.entries(kinds).map(([id,label])=>{
   const line=check(label,!existing||(routes.by_kind[id]??routes.default).length>0);
   line.firstChild.value=id;return line;
  });
  const controls=box('actions',button('全选',()=>toggles.forEach(row=>row.firstChild.checked=true)),button('全不选',()=>toggles.forEach(row=>row.firstChild.checked=false)));
  const prefix=input(data.prefix,'text',{maxlength:18,placeholder:'例如【'+org.name+'】'});
  const suffix=input(data.suffix,'text',{maxlength:18,placeholder:'例如 · 工作台'});
  const example=node('output',{class:'delivery-preview'});
  prefix.oninput=suffix.oninput=()=>{example.textContent='预览　'+prefix.value+'任务负责人变更'+suffix.value;};
  prefix.oninput();
  const save=node('button',{class:'primary',type:'submit'},'保存通知配置');
  const form=node('form',{class:'notification-config'},
   group('接收方式',box('channel-stack',p(profiles.length?'按顺序尝试成员已绑定的方式，成功后不重复发送。':'还没有全站渠道，请先到渠道库添加。'),
     pickers,address,callback,box('actions',button('管理全站渠道',openLibrary)))),
   group('哪些事项需要外部提醒',box('channel-stack',p('取消勾选后，成员仍可在站内查看待办。'),controls,box('event-picks',...toggles))),
   group('通知文字',box('notification-fields',field('固定前缀（选填）',prefix),field('固定后缀（选填）',suffix),example,
     p('微信模板要包含「通知事项」字段才能显示前后缀，文字长度受微信模板限制。'))),
   box('permission-actions',save,message,error));
  form.onsubmit=e=>{
   e.preventDefault();
   void using(save,error,async()=>{
    const selections=update().map(({id,version})=>({id,version}));
    const events=toggles.filter(row=>row.firstChild.checked).map(row=>row.firstChild.value);
    if(existing&&(!selections.length||!events.length)&&!confirm('将停止本组织的外部提醒，站内待办仍会保留。继续？'))return;
    await request('organizations/'+org.id+'/notification-channels','PATCH',{
     revision:data.revision,selections,public_origin:selections.length?origin.value.trim():'',events,prefix:prefix.value,suffix:suffix.value
    });
    const detail=form.parentElement;
    await reload();
    const status=detail.querySelector('.permission-actions [role=status]');
    if(status)status.textContent='通知配置已保存';
   });
  };
  return form;
 }
 return {organization,library};
}
