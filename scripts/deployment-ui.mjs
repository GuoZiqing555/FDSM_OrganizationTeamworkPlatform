import {notificationUI} from './channels.mjs';
import {backupPanel} from './backup-ui.mjs';
import {organizationGuide,helpButton} from './guides.mjs';
const byId=id=>document.getElementById(id);
const content=byId('content'),editor=byId('editor'),inspector=byId('inspector');
const orgForm=byId('org-form');
// The deployment console is separate from the organization frontend.
const inputMode=mode=>{
  const root=document.documentElement;
  if(root.dataset.motionInput!==mode)root.dataset.motionInput=mode;
};
document.addEventListener('pointerdown',()=>inputMode('pointer'),true);
document.addEventListener('keydown',()=>inputMode('keyboard'),true);
document.addEventListener('click',event=>inputMode(event.detail?'pointer':'keyboard'),true);
const featureControls=()=>[...orgForm.querySelectorAll('[data-config="features"] input[type=checkbox]:not([data-permission-tier])')];
const tierControls=()=>[...orgForm.querySelectorAll('[data-permission-tier]')];
const selectedTiers=()=>['admin',...tierControls().filter(field=>field.checked).map(field=>field.dataset.permissionTier),'restricted'];
function updateTierRanks(){
  const active=selectedTiers();
  for(const tag of orgForm.querySelectorAll('[data-tier-rank]')){
    const index=active.indexOf(tag.dataset.tierRank);
    tag.textContent=index<0?'停用':(index+1)+' 级';
  }
}
for(const field of tierControls())field.addEventListener('change',updateTierRanks);
let creationDefaults;
let token=sessionStorage.getItem('deployment_token'),page='organizations',editing,managedOrg,revision=0,orgs=[],serverDomain='',serverAccess='ports';
const gb=value=>(Number(value)/1024**3).toLocaleString('zh-CN',{maximumFractionDigits:3})+' GB';
const mb=value=>new Intl.NumberFormat('zh-CN',{maximumFractionDigits:1}).format(Number(value)/1024**2)+' MiB';
const gib=value=>new Intl.NumberFormat('zh-CN',{maximumFractionDigits:1}).format(value/1024**3);
const number=value=>new Intl.NumberFormat('zh-CN').format(Number(value));
const clock=value=>new Date(value).toLocaleString('zh-CN',{hour12:false});
const phases={running:'运行中',starting:'启动中',failed:'启动失败',stopping:'停止中',stopped:'已停止'};
const grantStatus={pending:'待接收',accepted:'已授权',expired:'已到期',revoked:'已撤回'};
const actions={notification_extension_installed:'安装或升级通知插件',notification_extension_removed:'卸载通知插件',notification_profile_saved:'保存全站通知渠道',notification_profile_deleted:'删除全站通知渠道',notification_channels_configured:'配置通知渠道',update_requested:'提交应用更新',update_succeeded:'应用切换成功',update_failed:'应用更新失败',platform_login:'登录平台',organization_created:'创建组织',organization_configured:'修改配置',runtime_start:'启动组织',
  runtime_stop:'停止组织',runtime_restart:'重启组织',runtime_ready:'服务就绪',runtime_failed:'服务异常',runtime_retry:'重试启动',share_offered:'发出共享邀请',
  share_members_updated:'配置共享成员',share_revoked:'撤回共享',shared_edit:'编辑共享项目',shared_add:'新增共享项目内容',backup_restored:'恢复备份',
  snapshot_import_started:'开始上传快照',snapshot_export_started:'开始下载快照',snapshot_cancelled:'取消传输',snapshot_exported:'完成下载',
  activation_rotated:'重新发放激活码',workday_configured:'设置工作日',share_redeemed:'领取共享',server_domain_configured:'设置服务器主域名',
  federation_peer_configured:'配置跨服务器连接',federation_peer_removed:'移除跨服务器连接',federation_share_redeemed:'对端组织领取共享'};
const managementGroups=[
  {label:'站点与品牌',entries:[
    {id:'profile',title:'组织资料',description:'修改名称和标志',icon:'M3 21h18M5 21V7l7-4 7 4v14M9 9h.01M15 9h.01M9 13h.01M15 13h.01M10 21v-4h4v4',display:settingsEditor('profile')},
    {id:'domain',title:'访问地址',description:'设置组织路径和端口访问地址',icon:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0zM2 12h20M12 2c3 3 4 6.5 4 10s-1 7-4 10c-3-3-4-6.5-4-10s1-7 4-10z',display:settingsEditor('domain')},
    {id:'login',title:'登录页',description:'设置登录文案和主图',icon:'M3 4h18v16H3zM3 8h18M8 14h7m-2-2 2 2-2 2',display:settingsEditor('login')}
  ]},
  {label:'工作台设置',entries:[
    {id:'features',title:'功能与界面',description:'切换工作台层级、任务卡片模式和功能开关',icon:'M4 7h16M4 17h16M8 4v6M16 14v6',display:settingsEditor('features')},
    {id:'workdays',title:'工作日设置',description:'维护节假日及调休上班日',icon:'M5 5h14v16H5zM5 10h14M8 3v4m8-4v4m-7 8 2 2 4-4',display:showWorkdays},
    {id:'local',title:'站内管理',description:'打开组织站点管理账号、部门和资料',icon:'M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2m17 0v-2a4 4 0 0 0-3-3.9M14 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0zm3-3.8a4 4 0 0 1 0 7.6',display:showLocal}
  ]},
  {label:'资源与接入',entries:[
    {id:'storage',title:'存储与上传',description:'分配文件空间和单次上传额度',icon:'M5 7h14l2 8v4H3v-4l2-8ZM3 15h18M7 17h.01M10 17h.01',display:settingsEditor('storage')},
    {id:'notifications',title:'通知渠道',description:'配置微信、邮箱和第三方投递服务',icon:'M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9m-8 12h4',display:showNotificationChannels},
    {id:'ai',title:'AI 接口',description:'维护接口地址、模型与密钥',icon:'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3ZM19 15v6m-3-3h6',display:settingsEditor('ai')},
    {id:'usage',title:'AI 用量',description:'按成员查看调用次数和 token 用量',icon:'M4 19h16M7 15v-4m5 4V5m5 10V8',display:showUsage}
  ]},
  {label:'运行维护',entries:[
    {id:'runtime',title:'运行与日志',description:'启用、停用、重启及检查运行日志',icon:'M3 4h18v16H3zM3 10h18M7 7h.01M7 14h.01M11 14h6',display:showRuntime},
    {id:'backups',title:'备份与恢复',description:'增量下载到电脑，或从本地目录恢复组织',icon:'M3 12a9 9 0 1 1 3 6.7M3 5v7h7M12 7v5l3 2',display:showBackups},
    {id:'audit',title:'组织操作记录',description:'查看这个组织的近期操作',icon:'M6 3h12v18H6zM9 7h6M9 11h6M9 15h6',display:showAudit}
  ]}
];
const management=new Map(managementGroups.flatMap(({entries})=>entries.map(entry=>[entry.id,entry])));
const orgPath=(id,section='')=>'/organizations/'+id+(section?'/'+section:'');
const route=()=>location.pathname.match(/^\/organizations\/([a-f0-9-]{36})(?:\/([a-z-]+))?\/?$/i);

function node(tag,properties={},...children){
  const element=document.createElement(tag);
  for(const [name,value] of Object.entries(properties)){
    if(name==='click')element.addEventListener('click',value);
    else if(value!==undefined)element.setAttribute(name,String(value));
  }
  element.append(...children);
  return element;
}
function button(label,click,primary=false){
  return node('button',{type:'button',click,class:primary?'primary':undefined},label);
}
function external(label,url){
  return node('a',{href:url,target:'_blank',rel:'noopener noreferrer'},label);
}
function visit(path){
  if(location.pathname!==path)history.pushState(null,'',path);
  page='organizations';
  updateNavigation();
  void render();
}
function link(path,...children){
  return node('a',{href:path,click:event=>{
    if(event.button||event.metaKey||event.ctrlKey||event.altKey||event.shiftKey)return;
    event.preventDefault();visit(path);
  }},...children);
}
function icon(path,size=21){
  const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),line=document.createElementNS(ns,'path');
  for(const [key,value] of Object.entries({width:size,height:size,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',
    'stroke-width':1.6,'stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'}))svg.setAttribute(key,value);
  line.setAttribute('d',path);svg.append(line);return svg;
}
function updateNavigation(){
  for(const item of document.querySelectorAll('[data-page]')){
    if(item.dataset.page===page)item.setAttribute('aria-current','page');
    else item.removeAttribute('aria-current');
  }
}
const channelUI=notificationUI({node,button,heading,group,dialog,content,request,using,alertNode,copy,
  refresh:()=>render(),openLibrary:()=>document.querySelector('[data-page="channels"]').click()});
const platformPages={
  organizations:{label:'组织列表',load:async()=>Promise.all([request('organizations'),request('organization-defaults')]),
    display([data,defaults]){orgs=data;creationDefaults=defaults;serverDomain=defaults.base_domain;serverAccess=defaults.access_mode;showOrganizations(data);}},
  channels:{label:'通知渠道',load:()=>request('notification-profiles'),display:channelUI.library},
  server:{label:'服务器管理',load:()=>request('server'),
    display(server){orgs=server.organizations;serverDomain=server.base_domain;serverAccess=server.access_mode;showServer(server);}},
  grants:{label:'协作授权',load:()=>request('grants'),
    display(grants){content.replaceChildren(heading('协作授权'),group('项目共享',...(grants.length?grants.map(grantRow):
      [node('p',{class:'empty'},'组织管理员可在项目或活动中创建链接，对方在工作台领取。')])));}},
  audit:{label:'平台操作记录',load:before=>request('audit'+(before?'?before='+before:'')),
    display(entries,before){
      content.replaceChildren(heading('平台操作记录',...(before?[button('最近记录',()=>render())]:[])),
        group('操作时间线',...(entries.length?entries.map(auditRow):[node('p',{class:'empty'},'暂无记录')]),
          ...(entries.length===25?[node('div',{class:'list-row'},button('更早记录',()=>render(entries.at(-1).id)))]:[])));
    }},
};
function row(...nodes){return node('div',{class:'row'},...nodes);}
function status(text,phase){return node('span',{class:'status','data-phase':phase},text);}
function group(title,...items){return node('section',{class:'group'},node('h2',{},title),...items);}
function alertNode(){return node('p',{role:'alert'});}
async function using(control,error,work){
  control.disabled=true;
  error.textContent='';
  try{await work();}catch(problem){error.textContent=problem.message;}
  finally{control.disabled=false;}
}
function operation(label,error,work){
  return button(label,event=>void using(event.currentTarget,error,work));
}

async function request(path,method='GET',body){
  const response=await fetch('/api/'+path,{method,headers:{
    ...(token?{authorization:'Bearer '+token}:{}),...(body?{'content-type':'application/json'}:{})
  },body:body?JSON.stringify(body):undefined});
  const data=await response.json();
  if(!response.ok){
    if(response.status===401&&path!=='login'){logout();show();}
    throw new Error(data.message||'操作失败');
  }
  return data;
}
function logout(){token=null;sessionStorage.removeItem('deployment_token');}
async function show(){
  byId('login').hidden=!!token;
  byId('console').hidden=!token;
  if(token)await render();
}
function heading(title,...buttons){
  return node('header',{class:'row head'},node('h1',{},title),node('div',{class:'actions'},...buttons));
}
function copy(text,label='复制'){
  const control=button(label,async()=>{
    try{await navigator.clipboard.writeText(text);control.textContent='已复制';}
    catch{control.textContent='请手动复制';}
  });
  return node('div',{class:'click-copy'},node('code',{},text),control);
}
function dialog(title,...children){
  inspector.scrollTop=0;
  inspector.replaceChildren(node('div',{class:'stack'},row(node('h2',{},title),
    node('button',{type:'button',class:'quiet close','aria-label':'关闭',click:()=>inspector.close()},'×')),...children));
  if(!inspector.open)inspector.showModal();
}
function activation(org,code){
  dialog(org.name+' · 初始管理员',
    node('p',{},'组织启动后，将激活码交给该组织管理员。对方设置密码后可用 admin 登录。'),
    copy(code,'复制激活码'),external('打开组织激活页面',(org.site_url||org.url)+'/login?activate=1'));
}

function lifecycle(org,error,refresh,label,action){
  return operation(label,error,async()=>{
    if(action!=='start'&&!confirm(`确定${label}「${org.name}」？这会中断当前连接，组织数据会保留。`))return;
    await request('organizations/'+org.id+'/lifecycle','POST',{action});
    await refresh();
  });
}
function organizationRow(org,error){
  return node('div',{class:'list-row'},
    node('div',{class:'identity'},node('strong',{},org.name),
      node('span',{class:'sub'},[org.site_url||org.url,org.workspace_mode==='two_level'?'二级模式':org.workspace_mode?'三级模式':null,org.quota_bytes?gb(org.quota_bytes):null].filter(Boolean).join(' · '))),
    status(!org.enabled&&org.phase==='stopped'?'已停用':phases[org.phase]||org.phase,org.phase),
    node('div',{class:'actions'},link(orgPath(org.id),'进入组织'),
      org.phase==='failed'&&org.enabled?lifecycle(org,error,render,'重试启动','start'):
        org.enabled?lifecycle(org,error,render,'停用组织','stop'):lifecycle(org,error,render,'启用组织','start')));
}
function showOrganizations(data){
  const error=alertNode();
  const active=data.filter(org=>org.phase==='running').length;
  content.replaceChildren(heading('组织列表',button('新建组织',()=>openEditor(),true)),error,
    node('div',{class:'grid'},
      group('组织列表',...(data.length?data.map(org=>organizationRow(org,error)):[node('p',{class:'empty'},'暂无组织。新建组织后，系统会分配独立的数据目录。')])),
      group('运行概况',
        node('div',{class:'list-row'},'运行中的组织',node('strong',{class:'number'},active+' / '+data.length)),
        node('div',{class:'list-row'},'文件额度合计',node('strong',{class:'number'},gb(data.reduce((sum,org)=>sum+org.quota_bytes,0)))))));
}
function serverMetric(label,used,total){
  return node('div',{class:'list-row server-metric'},node('span',{},label),node('strong',{class:'number'},total?gib(used)+' / '+gib(total)+' GiB':'—'),
    ...(total?[node('meter',{min:0,max:total,value:used,'aria-label':label})]:[]));
}
function peerEditor(peer){
  const error=alertNode(),name=node('input',{name:'name',value:peer?.name||'',required:'',maxlength:80}),
    id=node('input',{name:'peer_id',value:peer?.id||'',required:'',maxlength:36,readonly:peer?'':undefined}),
    origin=node('input',{name:'origin',type:'url',value:peer?.origin||'',required:'',placeholder:'https://other.example.org'}),
    secret=node('input',{name:'secret',type:'password',required:peer?undefined:'',minlength:64,maxlength:64,autocomplete:'off'});
  const save=node('button',{class:'primary',type:'submit'},'保存连接');
  const form=node('form',{class:'stack'},node('label',{},'服务器名称',name),node('label',{},'对端平台编号',id),
    node('label',{},'对端入口地址',origin),
    node('label',{},'连接密钥',secret,node('small',{class:'muted'},peer?'留空保留原密钥。':'填写双方约定的同一个 64 位十六进制密钥。')),
    error,row(button('取消',()=>inspector.close()),save));
  form.addEventListener('submit',event=>{
    event.preventDefault();void using(save,error,async()=>{
      await request('server/peers','POST',{id:id.value.trim(),name:name.value,origin:origin.value.trim(),secret:secret.value.trim()});
      inspector.close();await render();
    });
  });
  dialog(peer?'编辑服务器连接':'添加服务器连接',form);
}
function peerSection(server,error){
  const feedback=node('small',{role:'status'});
  return group('跨服务器连接',
    node('div',{class:'list-row'},node('div',{class:'identity'},node('strong',{},'本平台编号'),copy(server.platform_id,'复制编号')),
      button('添加服务器',()=>peerEditor(),true)),
    ...server.peers.map(peer=>node('div',{class:'list-row'},
      node('div',{class:'identity'},node('strong',{},peer.name),node('small',{class:'sub'},peer.origin)),
      node('div',{class:'actions'},button('编辑',()=>peerEditor(peer)),
        operation('测试连接',error,async()=>{feedback.textContent='';await request('server/peers/'+peer.id+'/test','POST',{});feedback.textContent=peer.name+' 已连接';}),
        operation('移除',error,async()=>{
          if(!confirm(`确定移除「${peer.name}」的服务器连接？对应的共享入口将暂停访问。`))return;
          await request('server/peers/'+peer.id,'DELETE');await render();
        })))),
    node('div',{class:'server-peer-note'},node('small',{class:'muted'},'两端总管理员分别录入对方编号、入口地址和同一密钥，测试通过后可领取对方的分享链接。'),feedback));
}
function updatesSection(){
  const panel=group('应用更新');
  panel.querySelector('h2').append(helpButton('updates',{button,dialog,node,icon}));
  const body=node('div',{class:'update-body'});
  panel.append(body);
  const phaseText=node('strong',{role:'status'},'正在检查运行版本…');
  body.append(phaseText);
  const describe=release=>!release?'无':release.id==='base'?'初始安装版':
    release.source==='github'?release.repository+' · '+(release.tag||release.sha?.slice(0,12)||release.ref):'ZIP · '+release.checksum.slice(0,12);
  function reauthenticate(){
    logout();
    void show();
    byId('login').querySelector('[role=alert]').textContent='服务已切换，请重新登录后在服务器管理查看更新结果。';
  }
  async function refresh(){
    if(!panel.isConnected || !token)return;
    let state;
    try{
      const response=await fetch('/api/server/updates',{headers:{authorization:'Bearer '+token}});
      if(response.status===401){reauthenticate();return;}
      if(!response.ok)throw new Error();
      state=await response.json();
    }catch{
      phaseText.textContent='正在重新连接部署平台…';
      setTimeout(refresh,3000);
      return;
    }
    if(!panel.isConnected || !token)return;
    if(!state.enabled){
      phaseText.textContent='在线更新需要通过 Ubuntu 启动脚本运行总后台。';
      return;
    }
    phaseText.textContent=state.message;
    const identity=node('div',{class:'update-versions'},node('span',{},'当前版本 · '+describe(state.current)),
      node('span',{},'上个版本 · '+describe(state.previous)));
    body.replaceChildren(identity,phaseText);
    if(state.job){
      body.append(node('small',{class:'muted'},clock(state.updatedAt)+' · 任务 '+state.job.id));
      if(state.job.checksum)body.append(node('code',{class:'sub'},'SHA-256 '+state.job.checksum));
    }
    if(state.busy){setTimeout(refresh,2200);return;}
    const repository=node('input',{value:state.pinned||'',placeholder:'owner/repository',autocomplete:'off'});
    repository.readOnly=!!state.pinned;
    const ref=node('input',{value:'latest',placeholder:'latest 或发布标签',maxlength:128});
    const file=node('input',{type:'file',accept:'.zip,application/zip'});
    const digest=node('input',{placeholder:'可选，64 位 SHA-256',maxlength:64,autocomplete:'off'});
    const password=node('input',{type:'password',autocomplete:'current-password',placeholder:'再次输入平台管理员密码'});
    const error=alertNode();
    function submit(label,source,primary=false){
      return button(label,async event=>{
        await using(event.currentTarget,error,async()=>{
          const archive=file.files[0];
          const github={repository:repository.value.trim(),ref:ref.value.trim()};
          if(source==='zip'&&(!archive||!archive.size||archive.size>64*1024**2))throw Error('请选择 64 MiB 以内的 ZIP 更新包');
          if(source==='github'&&(!github.repository||!github.ref))throw Error('请填写仓库和版本');
          if(!password.value){password.focus();throw Error('请先输入平台管理员密码');}
          const target=source==='zip'?archive.name:source==='github'?github.repository+' @ '+github.ref:describe(state.previous);
          if(!confirm('确定使用「'+target+'」？应用切换时会重启所有组织并退出总后台。请确认来源可信，且已完成数据备份。'))return;
          const headers={authorization:'Bearer '+token,'x-update-password':encodeURIComponent(password.value),
            'content-type':source==='zip'?'application/zip':'application/json'};
          password.value='';
          if(source==='zip'&&digest.value.trim())headers['x-archive-sha256']=digest.value.trim().toLowerCase();
          phaseText.textContent=source==='zip'?'正在上传更新包…':'正在提交任务…';
          try{
            const response=await fetch('/api/server/updates/'+source,{method:'POST',headers,
              body:source==='zip'?archive:JSON.stringify(source==='github'?github:{})});
            const result=await response.json();
            if(!response.ok)throw Error(result.message||'无法提交更新');
            await refresh();
          }catch(problem){phaseText.textContent=state.message;throw problem;}
        });
      },primary);
    }
    const label=(title,field)=>node('label',{},title,field);
    body.append(
      node('p',{class:'muted'},'先备份数据，再选择一种更新方式。预编译包只需联网安装依赖，切换时各组织会短暂重启。回退仅切换程序。'),
      node('div',{class:'guide-title'},icon('M3 4h18v16H3zM3 9h18M9 9v11M12 13h6m-6 3h4',28),
        node('div',{},node('strong',{},'本机发布包 · '+state.assetName),node('p',{},'GitHub 默认下载最新正式版的同名附件。也可以直接上传发布页的 ZIP。'))),
      label('更新确认',password),
      node('div',{class:'update-source'},label('GitHub 仓库',repository),label('发布标签',ref),submit('从 GitHub 更新','github',true)),
      node('div',{class:'update-source'},label('ZIP 更新包',file),label('校验码',digest),submit('上传并更新','zip',true)),
      node('small',{class:'muted'},'使用 npm run package:release 制作预编译包。上传源码包时会自动编译。'),
      error);
    if(state.previous)body.append(node('div',{},submit('回退到上个版本','rollback')));
  }
  queueMicrotask(refresh);
  return panel;
}
function showServer(server){
  const error=alertNode();
  const domain=node('input',{name:'base_domain',value:server.base_domain,placeholder:'example.org',maxlength:253,autocomplete:'off'});
  const mode=node('select',{},node('option',{value:'ports'},'端口直连与内网穿透'),node('option',{value:'domain'},'服务器域名与组织路径'));
  mode.value=server.access_mode;
  domain.disabled=mode.value==='ports';
  mode.addEventListener('change',()=>{domain.disabled=mode.value==='ports';});
  const save=button('保存访问模式',()=>using(save,error,async()=>{
    await request('server/domain','PATCH',{access_mode:mode.value,base_domain:domain.value});
    await render();
  }),true);
  const domainForm=node('form',{class:'server-domain-form'},node('label',{},'访问模式',mode),node('label',{},'服务器主域名',domain),save,
    node('small',{class:'muted'},'端口模式可转发组织网页端口或总后台端口 '+server.admin_port+'。服务器模式将 HTTPS 主域名代理到网关端口，组织地址形如 example.org/training。'));
  domainForm.addEventListener('submit',event=>{event.preventDefault();save.click();});
  content.replaceChildren(heading('服务器管理',button('刷新',()=>render())),error,node('div',{class:'grid server-grid'},
    group('组织服务',...(server.organizations.length?server.organizations.map(org=>node('div',{class:'server-organization'},
      organizationRow(org,error),node('p',{class:'sub server-ports'},'网页端口 '+org.web_port+' · API 端口 '+org.api_port))):
      [node('p',{class:'empty'},'暂无组织服务')])),
    group('本机资源',serverMetric('主机内存',server.memory_bytes-server.free_memory_bytes,server.memory_bytes),
      serverMetric('平台所在磁盘',server.disk_bytes-server.free_disk_bytes,server.disk_bytes),
      node('div',{class:'list-row'},'平台已运行',node('strong',{class:'number'},server.platform_uptime<60?server.platform_uptime+' 秒':Math.floor(server.platform_uptime/60)+' 分钟')),
      node('div',{class:'list-row'},'共享网页构建',node('code',{class:'sub'},server.build_id||'—')),
      node('div',{class:'list-row'},'域名网关',node('code',{class:'sub'},server.gateway_port?'127.0.0.1:'+server.gateway_port:'—')))),
    updatesSection(),group('组织访问地址',domainForm),peerSection(server,error));
}
function grantRow(grant){
  return node('div',{class:'list-row'},node('div',{class:'identity'},node('strong',{},grant.project_name),
    node('span',{class:'sub'},[grant.event_name,grant.host_name+' → '+(grant.guest_name||(grant.link_kind==='organization'?'组织分享链接':'公开链接')),grant.access==='edit'?'协同编辑':'只读'].filter(Boolean).join(' · '))),
    node('span',{class:'sub'},grant.expires?'至 '+clock(grant.expires):'撤回前有效'),status(grantStatus[grant.status]||grant.status,grant.status==='accepted'?'running':''));
}
function auditRow(entry){
  return node('div',{class:'list-row'},node('div',{class:'identity'},node('strong',{},actions[entry.action]||entry.action),
    node('span',{class:'sub'},entry.organization_name||'部署平台')),node('time',{},clock(entry.at)));
}
async function render(before){
  const attempt=++revision,view=page,current=route();
  try{
    if(current){
      const org=await request('organizations/'+current[1]);
      if(attempt===revision){managedOrg=org;showManagement(org,current[2]);}
    }else{
      const definition=platformPages[view]??platformPages.organizations;
      const data=await definition.load(before);
      if(attempt===revision)definition.display(data,before);
    }
  }catch(error){
    if(attempt===revision&&token)content.replaceChildren(heading('部署管理',...(current?[link('/','返回组织列表')]:[])),node('p',{role:'alert'},error.message),button('重试',()=>render()));
  }
}

async function showNotificationChannels(org,detail,error){
  const base='organizations/'+org.id,endpoint=base+'/notification-channels';
  detail.append(node('p',{class:'muted',role:'status'},'正在读取通知配置…'));
  let response;
  try{response=await request(endpoint);}
  catch(problem){if(detail.isConnected){error.textContent=problem.message;detail.replaceChildren(button('重新读取',()=>render()));}return;}
  if(!detail.isConnected)return;
  const {channels,kinds,running}=response;
  const history=node('div',{class:'group'},node('h2',{},'近期投递'));
  const historyRows=node('div');
  history.append(historyRows);
  const resultNames={pending:'待重试',sending:'正在投递',accepted:'服务已受理',delivered:'送达',skipped:'未投递',failed:'失败',uncertain:'结果待确认'};
  async function loadDeliveries(){
    if(!running){historyRows.replaceChildren(node('p',{class:'empty'},'启动组织后可查看投递记录'));return;}
    try{
      const rows=await request(base+'/notification-deliveries');
      historyRows.replaceChildren(...(rows.length?rows.map(row=>node('div',{class:'list-row'},
        node('div',{},node('strong',{},kinds[row.kind]||row.kind),node('small',{class:'sub'},row.display_name+' · '+(channels[row.channel]||row.channel||'站内'))),
        node('div',{},node('span',{},resultNames[row.state]||row.state),...(row.result_code?[node('span',{class:'sub'},' · '+row.result_code)]:[])),
        node('time',{},clock(row.changed_at)))):[node('p',{class:'empty'},'暂无投递记录')]));
    }catch(problem){historyRows.replaceChildren(node('p',{class:'empty'},problem.message));}
  }
  detail.replaceChildren(channelUI.organization(org,response,()=>showNotificationChannels(org,detail,error)),history);
  await loadDeliveries();
}

function showManagement(org,section){
  const activeSection=management.get(section),title=activeSection?.title;
  const breadcrumb=node('nav',{class:'org-breadcrumb','aria-label':'当前位置'},link('/','组织列表'),node('span',{'aria-hidden':true},'›'),
    ...(title?[link(orgPath(org.id),org.name),node('span',{'aria-hidden':true},'›'),node('span',{'aria-current':'page'},title)]:
      [node('span',{'aria-current':'page'},org.name)]));
  const error=alertNode(),detail=node('div',{class:'management-detail'});
  const organizationStatus=status(!org.enabled&&org.phase==='stopped'?'已停用':phases[org.phase],org.phase);
  const head=heading(title||org.name,...(title||org.phase!=='running'?[]:[
    external('打开工作台',org.site_url||org.url),external('打开组织登录页',(org.site_url||org.url)+'/login'),
    ...(org.site_url?[external('组织公开网址',org.site_url)]:[]),
  ]));
  const runtimeMessage=(!section||section==='runtime')&&(org.runtime_error||org.startup_stage);
  content.replaceChildren(breadcrumb,head,error,...(runtimeMessage?[node('p',{class:'sub',role:org.runtime_error?'alert':'status'},runtimeMessage)]:[]),detail);
  if(section&&!title){
    error.textContent='此管理页面不存在。';
    return;
  }
  if(!section){
    const overview=node('div',{class:'management-overview'},organizationStatus,
      node('span',{class:'sub'},gb(org.quota_bytes)+' 文件额度'),copy(org.id,'复制组织编号'));
    const entryFor=({id:key,title,description,icon:path})=>{
      const children=[icon(path,18),node('div',{},node('h3',{},title),node('p',{},key==='domain'&&org.domain?org.domain:description)),icon('m9 6 6 6-6 6',15)];
      const entry=key==='local'?node('a',{href:(org.site_url||org.url)+'/admin',target:'_blank',rel:'noopener noreferrer'},...children):
        link(orgPath(org.id,key),...children);
      if(key==='local'&&org.phase!=='running')return node('div',{class:'management-entry', 'aria-disabled':'true'},...children);
      entry.className='management-entry';
      return entry;
    };
    detail.append(overview,node('div',{class:'management-grid'},...managementGroups.map(({label,entries})=>
      node('section',{class:'management-category','aria-label':label},node('h2',{},label),
        node('div',{class:'management-category-list'},...entries.map(entryFor))))));
    if(org.phase==='running')void request('organizations/'+org.id+'/stats').then(stats=>{
      overview.children[1].textContent=mb(stats.stored_bytes)+' / '+gb(org.quota_bytes)+' · '+number(stats.projects)+' 个项目';
    }).catch(problem=>{if(error.isConnected)error.textContent=problem.message;});
    return;
  }
  void activeSection.display(org,detail,error,organizationStatus);
}

function settingsEditor(section){
  return (org,detail)=>openEditor(org,section,detail);
}

function showLocal(org,detail){
  detail.append(group('站内管理',org.phase==='running'?external('打开站内管理',(org.site_url||org.url)+'/admin'):
    node('p',{class:'muted'},'启用组织后可查看。')));
}

function showRuntime(org,detail,error,organizationStatus){
  const base='organizations/'+org.id;
  const logs=group('运行日志');
  detail.append(node('div',{class:'management-overview'},organizationStatus,
    node('div',{class:'actions'},...(org.enabled?
      [lifecycle(org,error,render,'停用组织','stop'),...(org.phase==='failed'?[lifecycle(org,error,render,'重试启动','start')]:
        org.phase==='running'?[lifecycle(org,error,render,'重启服务','restart')]:[])]:
      [lifecycle(org,error,render,'启用组织','start')]),button('刷新状态',()=>render()))),
    logs);
  const output=node('pre',{class:'runtime-log',hidden:true});
  logs.append(node('div',{class:'list-row'},node('div',{class:'actions'},...['api','web'].map(service=>
    operation(service==='api'?'API 运行日志':'网页运行日志',error,async()=>{
      const data=await request(base+'/logs?service='+service);output.textContent=data.log||'暂无运行日志';output.hidden=false;
    })))),output);
  if(org.phase==='running')void request(base+'/stats').then(stats=>{
    if(!stats.activated)detail.append(operation('重新发放激活码',error,async()=>{
      if(!confirm('旧激活码会失效，组织将重启。继续吗？'))return;
      const data=await request(base+'/lifecycle','POST',{action:'reset_activation'});
      activation(org,data.activation_code);await render();
    }));
  }).catch(problem=>{if(error.isConnected)error.textContent=problem.message;});
}

function showBackups(org,detail,error){
  backupPanel(org,detail,error,{node,button,group,token:()=>token,activation,lifecycle,render});
}

function organizationRecords(section,title,rowsFor){
  return async (org,detail,error)=>{
    const loading=node('p',{class:'muted',role:'status'},org.phase==='running'?'正在读取…':'启用组织后可查看。');
    detail.append(loading);
    if(org.phase!=='running')return;
    try{
      const entries=rowsFor(await request('organizations/'+org.id+'/'+section));
      detail.replaceChildren(group(title,...(entries.length?entries:[node('p',{class:'empty'},'暂无记录')])));
    }catch(problem){loading.remove();error.textContent=problem.message;}
  };
}

function showAudit(org,detail,error){
  return organizationRecords('audit','最近操作',rows=>rows.map(entry=>node('div',{class:'list-row'},
    node('span',{},entry.entity_type+' · '+entry.action),node('time',{},clock(entry.created_at)))))(org,detail,error);
}

function showUsage(org,detail,error){
  return organizationRecords('usage','成员用量',rows=>rows.filter(item=>item.calls>0).map(item=>node('div',{class:'list-row'},
    node('strong',{},item.display_name),node('span',{},number(item.calls)+' 次 · '+number(item.total_tokens)+' tokens'))))(org,detail,error);
}

function showWorkdays(org,detail,error){
  if(org.phase!=='running'){
    detail.append(node('p',{class:'muted'},'组织服务运行后可设置工作日。'),link(orgPath(org.id,'runtime'),'查看运行状态'));
    return;
  }
  const endpoint='organizations/'+org.id+'/workdays',kind=node('select',{name:'working'},
    node('option',{value:'false'},'休息日'),node('option',{value:'true'},'工作日'));
  const date=node('input',{name:'day',type:'date',required:''});
  const submit=node('button',{type:'submit',class:'primary'},'保存');
  const feedback=node('p',{role:'status',class:'workday-feedback'});
  const form=node('form',{class:'workday-editor'},node('p',{class:'muted'},'默认周一至周五为工作日。日历调整会更新使用「活动前最后工作日」规则的任务截止日期。'),
    node('div',{class:'workday-fields'},node('label',{},'日期',date),node('label',{},'日期类型',kind),submit),feedback);
  const list=node('div',{class:'workday-list'});
  detail.append(form,group('已设置的日期',list));
  const pageSize=20;
  let rows=[],page=0;
  function showRows(){
    const last=Math.max(0,Math.ceil(rows.length/pageSize)-1);
    page=Math.min(page,last);
    list.replaceChildren(...rows.slice(page*pageSize,(page+1)*pageSize).map(item=>node('div',{class:'list-row'},
      node('time',{datetime:item.day},item.day),node('span',{},item.is_workday?'工作日':'休息日'),
      button('编辑',()=>{date.value=item.day;kind.value=String(item.is_workday);feedback.textContent='';date.focus();}))));
    if(!rows.length)list.append(node('p',{class:'empty'},'暂无节假日或调休设置'));
    if(last){
      const previous=button('上一页',()=>{page--;showRows();}),next=button('下一页',()=>{page++;showRows();});
      previous.disabled=page===0;next.disabled=page===last;
      const number=button(`第 ${page+1} / ${last+1} 页`,()=>{
        const input=node('input',{class:'workday-page-input',type:'text',inputmode:'numeric','aria-label':'跳转页码',value:String(page+1)});
        const field=node('span',{class:'workday-page-edit'},'第 ',input,` / ${last+1} 页`);
        let canceled=false;
        number.replaceWith(field);
        input.focus();input.select();
        input.addEventListener('keydown',event=>{
          if(event.key==='Escape'){canceled=true;input.blur();}
          if(event.key==='Enter'){event.preventDefault();input.blur();}
        });
        input.addEventListener('blur',()=>{
          if(!canceled&&/^\d+$/.test(input.value))page=Math.min(last+1,Math.max(1,Number(input.value)))-1;
          showRows();
        },{once:true});
      });
      number.title='点击输入页码';
      list.append(node('div',{class:'list-row workday-pagination'},previous,number,next));
    }
  }
  async function load(){
    rows=await request(endpoint);
    showRows();
    submit.disabled=false;
  }
  submit.disabled=true;
  list.append(node('p',{class:'empty',role:'status'},'正在读取工作日设置…'));
  void load().catch(problem=>{error.textContent=problem.message;list.replaceChildren(button('重新读取',()=>render()));});
  form.addEventListener('submit',event=>{
    event.preventDefault();
    if(submit.disabled)return;
    const entry={day:date.value,is_workday:kind.value==='true'};
    void using(submit,error,async()=>{
      feedback.textContent='正在保存…';
      try{
        await request(endpoint,'POST',entry);
        const index=rows.findIndex(item=>item.day===entry.day);
        if(index<0)rows.push(entry);
        else rows[index]=entry;
        rows.sort((a,b)=>a.day.localeCompare(b.day));
        page=Math.floor(rows.findIndex(item=>item.day===entry.day)/pageSize);
        showRows();
        feedback.textContent='已保存';
      }catch(problem){feedback.textContent='';throw problem;}
    });
  });
}

const wizard=organizationGuide(orgForm,{node,icon,button,selectedTiers});
function openEditor(org,section,target){
  editing=org;
  (target||editor).append(orgForm);
  orgForm.reset();
  byId('editor-heading').hidden=!!org;
  byId('cancel-org').hidden=!!org;
  byId('save-org').textContent=org?'保存配置':'创建组织';
  byId('editor-error').textContent='';
  byId('editor-status').textContent='';
  byId('remove-logo').hidden=!org?.logo;
  for(const fieldset of orgForm.querySelectorAll('[data-config]')){
    fieldset.hidden=fieldset.disabled=org?fieldset.dataset.config!==section:['ai','login'].includes(fieldset.dataset.config);
  }
  byId('load-models').disabled=!org?.has_key;
  const fields=orgForm.elements;
  fields.namedItem('name').value=org?.name||'';
  fields.path_prefix.value=org?.path_prefix||'';
  fields.access_url.value=org?.access_url||'';
  updateSubdomainPreview();
  fields.loginTitle.value=org?.login?.title||'';
  fields.loginDescription.value=org?.login?.description||'';
  fields.loginImageMode.value=org?.login?.image_mode||'default';
  updateLoginImageField();
  const preview=byId('preview-login');
  preview.hidden=org?.phase!=='running';
  if(!preview.hidden)preview.href=(org.site_url||org.url)+'/login';
  fields.quota.value=org?org.quota_bytes/1024**3:5;
  fields.upload.value=org?.max_upload_mib??256;
  fields.mode.value=org?org.workspace_mode||'three_level':creationDefaults.workspace_mode;
  fields.cardMode.value=org?org.task_card_mode||'full':creationDefaults.task_card_mode;
  fields.base_url.value=org?.ai.base_url||'';
  fields.model.value=org?.ai.model||'';
  fields.api_key.placeholder=org?.has_key?'已配置，可填写新密钥':'尚未配置';
  byId('models').replaceChildren();
  for(const field of featureControls())field.checked=org?org.features[field.name]??field.defaultChecked:creationDefaults.features[field.name];
  for(const field of tierControls())field.checked=org?.permission_tiers?.includes(field.dataset.permissionTier)??true;
  updateTierRanks();
  wizard.open(!org);
  if(!org)editor.showModal();
}
function updateLoginImageField(){
  const fields=orgForm.elements;
  const custom=fields.loginImageMode.value==='custom';
  const configured=!!editing?.login?.digest;
  byId('login-image-field').hidden=!custom;
  fields.loginImage.disabled=!custom;
  fields.loginImage.required=custom&&!configured;
  byId('login-image-hint').textContent='支持 PNG、JPG 或 WebP，最多 3 MiB。上传后会自动压缩为 JPG。'+(configured?'留空沿用当前主图。':'');
}
orgForm.elements.loginImageMode.addEventListener('change',updateLoginImageField);
function updateSubdomainPreview(){
  const base=editing?.base_domain??serverDomain;
  const prefix=orgForm.elements.path_prefix.value.trim().toLowerCase()||'自动分配';
  const mode=editing?.access_mode??serverAccess;
  byId('subdomain-preview').textContent=mode==='domain'&&base?`组织网址 https://${base}/${prefix}`:orgForm.elements.access_url.value.trim()||'当前使用组织网页端口，可填写内网穿透地址。';
}
orgForm.elements.path_prefix.addEventListener('input',updateSubdomainPreview);
orgForm.elements.access_url.addEventListener('input',updateSubdomainPreview);
function readImage(file,limit,message){
  if(file.size>limit)throw new Error(message);
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(String(reader.result).split(',')[1]);
    reader.onerror=()=>reject(new Error('图片读取失败'));
    reader.readAsDataURL(file);
  });
}
orgForm.addEventListener('submit',event=>{
  event.preventDefault();
  if(!editing&&!wizard.ready())return;
  const org=editing,section=route()?.[2];
  void using(byId('save-org'),byId('editor-error'),async()=>{
    byId('editor-status').textContent='';
    const fields=new FormData(orgForm);
    const file=fields.get('logo');
    const body={};
    if(fields.has('path_prefix')){body.path_prefix=fields.get('path_prefix');body.access_url=fields.get('access_url');}
    if(fields.has('name')){
      body.name=fields.get('name');
      if(file?.size)body.logo_data=await readImage(file,512000,'请选择小于 500 KB 的 PNG 文件');
      else if(fields.has('removeLogo'))body.logo_data='';
    }
    if(fields.has('loginTitle')){
      body.login={title:fields.get('loginTitle'),description:fields.get('loginDescription'),image_mode:fields.get('loginImageMode')};
      const image=fields.get('loginImage');
      if(image?.size)body.login_image_data=await readImage(image,3*1024**2,'登录页主图最多 3 MiB');
    }
    if(fields.has('quota'))Object.assign(body,{quota_mib:Math.round(Number(fields.get('quota'))*1024),max_upload_mib:Number(fields.get('upload'))});
    if(fields.has('mode'))Object.assign(body,{workspace_mode:fields.get('mode'),task_card_mode:fields.get('cardMode'),permission_tiers:selectedTiers(),
      features:Object.fromEntries(featureControls().map(field=>[field.name,fields.has(field.name)]))});
    if(fields.has('base_url'))Object.assign(body,{ai:{base_url:fields.get('base_url'),model:fields.get('model')},
      api_key:fields.get('api_key'),clear_api_key:fields.has('clear_api_key')});
    if(org){
      const updated=await request('organizations/'+org.id+'/configure','PATCH',{...body,revision:org.revision});
      if(editing===org&&route()?.[1]===org.id&&route()?.[2]===section){
        showManagement(updated,section);
        byId('editor-status').textContent='配置已保存';
      }
    }else{
      const created=await request('organizations','POST',body);
      editor.close();
      activation(created,created.activation_code);
      await render();
    }
  });
});
byId('load-models').addEventListener('click',event=>using(event.currentTarget,byId('editor-error'),async()=>{
  const data=await request('organizations/'+editing.id+'/models');
  byId('models').replaceChildren(...data.models.map(value=>node('option',{value})));
  orgForm.elements.model.focus();
}));
document.querySelectorAll('[data-close]').forEach(control=>control.addEventListener('click',()=>editor.close()));
byId('login-form').addEventListener('submit',event=>{
  event.preventDefault();
  const form=event.currentTarget;
  void using(form.querySelector('button'),byId('login-error'),async()=>{
    const result=await request('login','POST',{password:new FormData(form).get('password')});
    form.reset();
    token=result.token;
    sessionStorage.setItem('deployment_token',token);
    await show();
  });
});
byId('logout').addEventListener('click',async()=>{
  try{await request('logout','POST',{});}finally{logout();await show();}
});
byId('platform-navigation').replaceChildren(...Object.entries(platformPages).map(([key,{label}])=>
  node('button',{type:'button','data-page':key,'aria-current':key===page?'page':undefined,click:()=>{
    if(location.pathname!=='/')history.pushState(null,'','/');
    page=key;
    updateNavigation();
    void render();
  }},label)));
window.addEventListener('popstate',()=>{
  page='organizations';
  updateNavigation();
  if(token)void render();
});
setInterval(()=>{
  if(!token||editor.open||inspector.open)return;
  const current=route();
  const waiting=current?managedOrg?.id===current[1]&&managedOrg.phase==='starting'&&
    (!current[2]||current[2]==='runtime'&&!content.querySelector('.runtime-log:not([hidden])')):
    ['organizations','server'].includes(page)&&orgs.some(org=>org.phase==='starting');
  if(waiting)void render();
},3000);
void show();
