// All plugin-supplied copy is rendered as text. Only this console creates links and controls.
const route='notification-extensions';
const examples=[
 ['pushover','Pushover','通过应用令牌发送，成员使用个人 User Key 绑定。'],
 ['bark','Bark','适用于 iPhone，成员使用 Bark 设备密钥绑定。'],
];
const authText=auth=>({
 none:'无需应用凭证',bearer:'Bearer 令牌',body:'请求体字段 '+auth.field,header:'请求头 '+auth.field,
})[auth.type];

export function extensionUI({node,button,group,dialog,request,using,alertNode,library,edit}){
 const box=(cls,...children)=>node('div',{class:cls},...children);
 const p=text=>node('p',{},text);
 const strong=text=>node('strong',{},text);
 const line=(label,value)=>box('extension-line',strong(label),node('span',{},value));
 const explain=m=>box('extension-facts',
  line('插件版本',m.id+'  ·  v'+m.version),line(m.verification?'发送地址':'发送站点',m.endpoint),line('认证方式',authText(m.auth)),
  line('成员填写',m.recipient_label));
 const templates=m=>node('details',{class:'extension-requests'},
  node('summary',{},'查看发送内容与成功条件'),
  strong('绑定确认码'),node('pre',{},JSON.stringify(m.verification,null,2)),
  strong('日常通知'),node('pre',{},JSON.stringify(m.notification,null,2)),
  p(m.success?'接口需返回 2xx，且 '+m.success.field+' 等于 '+JSON.stringify(m.success.equals)+'。':'接口返回 2xx 即视为受理。'));
 function tips(m){
  return button('提示',()=>dialog(m.name+' · 提示',explain(m),
   box('provider-diagram',node('b',{},'配置渠道'),'→',node('b',{},'组织选用'),'→',node('b',{},'成员验证')),
   strong('准备渠道'),p(m.admin_guide),strong('成员如何绑定'),p(m.guide),
   p('成员在「账号设置 → 通知接收」填写自己的'+m.recipient_label+'，再回填收到的六位确认码。'),...(m.verification?[templates(m)]:[])));
 }
 const reload=async message=>library(await request('notification-profiles'),message);
 function upload(){
  const error=alertNode(),detail=box('extension-preview');
  const file=node('input',{type:'file',accept:'.json,application/json','aria-label':'选择插件文件'});
  const choose=button('选择 JSON 文件',()=>file.click(),true);
  file.hidden=true;
  const source=node('span',{},'最多 32 KB');
  const intro=p('选择插件文件，或从下方示例开始。上传同一插件的更高版本即可升级。');
  const picker=box('extension-picker',file,choose,source);
  let busy=false;
  async function locked(control,work){
   if(busy)return;
   busy=true;
   const inputs=[choose,...samples.flatMap(el=>Array.from(el.querySelectorAll('button')))];
   for(const button of inputs)button.disabled=true;
   try{await using(control,error,work);}
   finally{busy=false;for(const button of inputs)button.disabled=false;}
  }
  async function preview(name,load){
   if(busy)return;
   detail.replaceChildren();intro.hidden=false;
   source.textContent=name;
   await locked(choose,async()=>{
    const content=await load();
    const result=await request(route+'/preview','POST',{file:content});
    if(!picker.isConnected)return;
    const {manifest:m,previous,profiles,organizations}=result;
    const install=button(previous?'确认升级':'确认安装',e=>void locked(e.currentTarget,async()=>{
     const reply=await request(route,'POST',{file:content,expected_version:previous});
     picker.closest('dialog')?.close();
     await reload(reply.pending.length?'已保存，请重新加载以下组织的配置　'+reply.pending.join('、'):
      previous?'已升级「'+m.name+'」，现有渠道已更新。':'已安装「'+m.name+'」。请在「通知插件」中为它新建渠道。');
    }),true);
    intro.hidden=true;
    picker.closest('dialog').scrollTop=0;
    detail.replaceChildren(node('h3',{},m.name+(previous?' · 从 v'+previous+' 升级到 v'+m.version:' · 安装预览')),
     explain(m),box('extension-guidance',strong('配置说明'),p(m.admin_guide)),box('extension-guidance',strong('成员绑定说明'),p(m.guide)),
     ...(previous?[p('本次升级会更新 '+profiles+' 个渠道。'+(organizations.length?'涉及组织　'+organizations.join('、'):'暂无组织选用。'))]:[]),
     templates(m),
     p('请确认你信任此服务。绑定和投递时，接收编号、确认码或通知内容会发到上面的地址。'),
     box('actions',install,button('取消',()=>picker.closest('dialog')?.close())));
   });
  }
  file.onchange=()=>{
   const item=file.files[0];file.value='';
   if(!item)return;
   void preview(item.name,async()=>{
    if(!/\.json$/i.test(item.name)||item.size>32768)throw Error('请上传不超过 32 KB 的 .json 文件');
    return item.text();
   });
  };
  const samples=examples.map(([id,title,description])=>{
   const url='/notice-example-'+id+'.json';
   return box('list-row',box('identity',strong(title),p(description)),
    box('actions',node('a',{href:url,download:id+'.json'},'下载示例'),
     button('预览 '+title,()=>void preview(id+'.json',async()=>{
      const result=await fetch(url);
      if(!result.ok)throw Error('无法读取示例，请重试');
      return result.text();
     }))));
  });
  dialog('上传通知插件',intro,
   picker,error,detail,group('示例插件',...samples),
   node('details',{class:'extension-requests'},node('summary',{},'如何编写自己的插件？'),
    p('下载示例，按第三方文档修改 ID、名称、说明、接口地址和请求字段。请使用支持个人投递的 HTTPS POST 接口，消息格式为 JSON。'),
    p('确认码请求需包含 {{recipient}} 和 {{code}}，通知请求需包含 {{recipient}} 和 {{title}}，还可以使用 {{url}}、{{kind}}。'),
    p('应用凭证请在新建渠道时填写。请勿把真实密钥放进文件、示例或说明里。'),
    node('a',{href:'/notification-extensions.md',download:'notification-extensions.md'},'下载插件编写指南')));
 }
 function installed(data){
  const error=alertNode();
  const rows=Object.entries(data.extensions).map(([type,m])=>{
   const linked=data.profiles.filter(item=>item.type===type);
   const remove=button('卸载',e=>void using(e.currentTarget,error,async()=>{
    if(linked.length)throw Error('请先删除使用此插件的渠道　'+linked.map(i=>i.name).join('、'));
    if(!confirm('确定卸载「'+m.name+'」？之后可以重新上传。'))return;
    await request(route+'/'+type+'?version='+m.version,'DELETE');
    await reload('已卸载「'+m.name+'」。');
   }));
   return box('list-row extension-entry',box('identity',strong(m.name+'  ·  v'+m.version),
    p(new URL(m.endpoint).hostname+'  ·  '+linked.length+' 个渠道')),
    box('actions',tips(m),button('新建 '+m.name,()=>edit(data,type)),remove));
  });
  return group('通知插件',error,...(rows.length?rows:[box('list-row',
   box('identity',strong('接入更多通知服务'),p('上传 JSON 文件即可添加新的接收方式。也可以先试试 Bark 和 Pushover 示例。')),
   button('查看示例',upload))]));
 }
 return {upload,installed,tips};
}
