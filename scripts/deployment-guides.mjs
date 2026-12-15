const paths={
 team:'M4 20v-3a5 5 0 0 1 10 0v3M9 4a3 3 0 1 1 0 6a3 3 0 1 1 0-6M16 5a3 3 0 0 1 0 6M17 13q4 1 4 6',
 panel:'M3 4h18v16H3zM3 9h18M9 9v11M12 13h6m-6 3h4',
 folder:'M2 6h8l2 2h10l-2 11H4L2 6zM6 11h11',
 mail:'M2 5h20v14H2zM2 6l10 8L22 6',
 map:'M4 4h6v6H4zM14 14h6v6h-6zM7 10v7h7M14 7h6v3',
 shield:'M12 2l8 3v7q0 6-8 10-8-4-8-10V5zM8 12l3 3 5-6',
 check:'M4 4h10M4 9h6M4 14h4m2 2 4 4 8-10',
 photo:'M3 4h18v16H3zM4 16l5-5 4 4 3-3 5 5M15 7h2v2h-2z',
 link:'M8 8l3-3a5 5 0 0 1 7 7l-2 2M16 16l-3 3a5 5 0 0 1-7-7l2-2M8 16l8-8',
 box:'M3 7l9-5 9 5v10l-9 5-9-5zM3 7l9 5 9-5M12 12v10',
};
const hints={
 name:['team','填一个成员熟悉的名字，方便大家认出自己的组织。'],
 logo:['photo','可先跳过。方形 PNG 显示更清楚，最大 500 KB、2048 × 2048 像素。'],
 path_prefix:['link','共用域名时，这是网址的最后一段。可用小写字母、数字和短横线，留空会自动分配。'],
 access_url:['link','仅在通过端口和内网穿透访问时填写服务商给你的根地址。还没准备好可以留空。'],
 quota:['box','整个组织可以存放多少文件。默认 5 GB，1 GB 按 1024 MiB 计算。'],
 upload:['folder','限制一次上传的大小。建议从 256 MiB 开始，不能超过组织总额度。'],
 admin:['shield','负责系统设置和账号管理，始终保留。'], full:['shield','适合需要统筹组织工作的负责人。'],
 standard:['team','适合日常安排项目和活动的成员。'], basic:['team','适合参与执行、处理自己任务的成员。'],
 restricted:['shield','适合临时协作，始终保留。'],
 announcement:['mail','管理员发布一则公告，成员可以从导航栏查看。'],
 ai:['panel','开启对话与辅助操作。创建后请到模型与用量里配置接口。'],
 documents:['folder','和同事一起编辑文字、表格和问卷。'],
 review:['check','需要负责人确认成果时再打开。'],component_status:['check','单独标记任务中每项内容的进度。'],
 component_assignees:['team','把同一任务里的不同部分分给不同成员。'],project_templates:['folder','把常用的项目安排保存下来，下次直接复用。'],
 showcase:['photo','用已发布的海报介绍部门和活动。'],animations:['panel','页面切换时加入过渡，尊重设备的减少动态效果设置。'],
 volunteers:['team','集中整理志愿者资料。'],images:['photo','集中存放和查找活动图片。'],gallery:['panel','把完成的作品整理成可浏览的合集。'],
 event_people:['team','在活动里记录到场人员。'],event_materials:['box','出发前逐项清点要带的物品。'],
};
export function organizationGuide(form,{node,icon,button,selectedTiers}){
 const fields=form.elements,part=id=>form.querySelector('[data-config="'+id+'"]');
 const [layout,tiers,toggles,library,events]=part('features').children;
 const chart=node('div',{class:'workspace-preview'});
 layout.after(chart);
 function preview(){
  const levels=fields.mode.value==='two_level'?['活动','任务']:['项目','活动','任务'];
  const simple=fields.cardMode.value==='simple';
  const ribbon=node('div',{class:'guide-ribbon'},...levels.flatMap((label,i)=>[
    ...(i?[icon('M3 12h17m-6-6 6 6-6 6',16)]:[]),node('span',{},label)]));
  chart.replaceChildren(ribbon,
    node('img',{src:simple?'/guide-simple.png':'/guide-full.png',alt:simple?'简洁模式的文字记录，带留言列表和发送按钮':'完整模式的文字记录，可直接编辑内容'}),
    node('p',{},simple?'普通文字任务按留言逐条记录，活动地点可以直接填写。':'普通文字任务可以直接修改记录，也可以组合多种组件。'));
 }
 fields.mode.addEventListener('change',preview);fields.cardMode.addEventListener('change',preview);
 const pages=[
  ['team','先认识一下你的组织','给组织起个名字，标志以后也可以添加。',[part('profile')]],
  ['panel','选择工作台的样子','二级从活动开始，三级可以用项目归组。切换卡片模式来预览同一项任务。',[layout]],
  ['shield','谁来协助管理','选择团队需要的权限。取消某一级时，对应角色将使用下一级权限。',[tiers]],
  ['check','选出常用功能','先打开团队会用到的功能，其他功能可以以后再加。',[toggles]],
  ['folder','整理资料和活动现场','为大家保留常用的资料入口，按需增加现场记录。',[library,events]],
  ['link','设置访问方式和空间','没有域名也可以开始，系统会分配独立端口。',[part('domain'),part('storage')]],
  ['check','最后，核对一下','可以返回修改。创建后，请把激活码交给组织的首位管理员。',[]],
 ];
 const title=node('div',{class:'guide-title',tabindex:'-1','aria-live':'polite'}),summary=node('div',{class:'guide-review'});
 const back=button('上一步',()=>show(index-1)),save=form.querySelector('#save-org'),error=form.querySelector('#editor-error');
 save.before(back);form.querySelector('header').after(title);error.before(summary);
 for(const section of [...new Set(pages.flatMap(page=>page[3])),chart,summary])section.classList.add('guide-page');
 let index=0;
 for(const field of form.querySelectorAll('label,.check:not(label)')){
  const key=field.querySelector('[data-tier-rank]')?.dataset.tierRank||field.querySelector('input,select')?.name;
  if(!hints[key])continue;
  const [symbol,description]=hints[key];
  field.append(node('span',{class:'field-hint'},icon(paths[symbol],17),description));
 }
 function show(page){
  form.dataset.direction=title.hidden?'initial':page<index?'back':'next';
  index=page;title.hidden=false;
  const [symbol,heading,hint,sections]=pages[index],last=index===pages.length-1;
  title.replaceChildren(icon(paths[symbol],32),node('div',{},node('strong',{},'第 '+(index+1)+' 步，共 '+pages.length+' 步'),
    node('h2',{},heading),node('p',{},hint)));
  for(const block of [part('profile'),part('domain'),part('storage'),layout,tiers,toggles,library,events])
    block.hidden=!sections.includes(block);
  part('features').hidden=!sections.some(block=>block.parentNode===part('features'));
  chart.hidden=index!==1;if(index===1)preview();
  back.hidden=index===0;save.textContent=last?'创建组织':'下一步';error.textContent='';summary.hidden=!last;
  if(last){
   const selected=[...form.querySelectorAll('[data-config="features"] input:checked:not([data-permission-tier])')];
   const names=blocks=>selected.filter(f=>blocks.some(b=>b.contains(f))).map(f=>f.nextSibling.textContent.trim()).join('、')||'暂不开启';
   const rows=[['组织',fields.namedItem('name').value.trim(),0],['工作台',[fields.mode,fields.cardMode].map(f=>f.selectedOptions[0].text).join(' · '),1],
    ['权限',selectedTiers().length+' 个档位',2],['功能',names([toggles]),3],['资料与现场',names([library,events]),4],
    ['访问',[fields.path_prefix.value||'自动分配路径',fields.access_url.value].filter(Boolean).join(' · '),5],['文件','总计 '+fields.quota.value+' GB，单次 '+fields.upload.value+' MiB',5]];
   summary.replaceChildren(...rows.map(([key,value,target])=>node('div',{class:'row'},node('strong',{},key),node('span',{},value),button('修改'+key,()=>show(target)))));
  }
  title.focus({preventScroll:true});form.closest('dialog').scrollTop=0;
 }
 return {
  open(creating){
   form.classList.toggle('creating',creating);
   for(const block of [layout,tiers,toggles,library,events])block.hidden=false;
   title.hidden=back.hidden=summary.hidden=chart.hidden=true;
   if(creating)show(0);
  },
  ready(){
   if(index===0&&!fields.namedItem('name').value.trim()){error.textContent='请给组织起个名字。';return false;}
   if(index===0&&fields.logo.files[0]?.size>512000){error.textContent='请选择 500 KB 以内的 PNG 图片。';return false;}
   if(index===5&&Number(fields.upload.value)>Number(fields.quota.value)*1024){error.textContent='单次上传上限不能超过总额度。';return false;}
   if(index===pages.length-1)return true;
   show(index+1);return false;
  },
 };
}

const topics={
 updates:[
  ['shield','开始前，留一份备份','请从可信发布者获取版本，核对服务器架构、Node 版本和至少 2 GiB 可用空间。先备份注册表、registry.key、各组织数据库和上传目录。在低峰期操作，切换时所有组织会短暂重启。'],
  ['folder','从 GitHub 下载','在仓库 Releases 查看已发布的版本。填写 owner/repository，保留 latest 可获取最新正式版，也可填写发布标签。附件需为本机对应的预编译 ZIP。私有仓库请在服务器指定仓库及只读令牌，页面无需填写令牌。'],
  ['box','上传 ZIP','选择发布页的 org-os-系统-架构.zip。制作方可以在匹配目标环境的干净构建目录执行 npm run package:release。包内需有更新清单、API dist、网页 .next、锁文件和运行脚本。请不要自行压缩工作目录。可从可信发布记录复制 64 位 SHA-256 校验码。'],
  ['check','确认并查看结果','输入平台管理员密码，确认目标后提交一次。系统校验版本并联网安装锁定依赖，预编译版本跳过应用编译。切换后请重新登录查看结果。启动检查失败会尝试恢复原程序，手动回退也只切换程序，数据恢复需使用备份。'],
 ],
};
export function helpButton(topic,{button,dialog,node,icon}){
 const label=topic==='updates'?'应用更新提示':'通知渠道提示';
 const control=button('提示',()=>dialog(label,...topics[topic].map(([symbol,title,text],i)=>
  node('section',{class:'guide-step'},icon(paths[symbol],24),node('div',{},node('h3',{},(i+1)+' · '+title),node('p',{},text),
   ...(topic==='notifications'&&i===2?[node('a',{href:'https://mp.weixin.qq.com/',target:'_blank',rel:'noopener noreferrer'},'打开微信公众平台 ↗')]:[]))))));
 control.prepend(icon('M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20M9 9a3 3 0 1 1 4 3l-1 2m0 3h.01',16));
 control.className='guide-help';
 return control;
}
