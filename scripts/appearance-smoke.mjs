import assert from 'node:assert/strict';
import theme from '../packages/organization-assembly/theme.cjs';

export async function checkPersonalAppearance({page,member,org,request}){
 const adminToken=await page.evaluate(()=>localStorage.getItem('org_token'));
 const memberToken=await member.evaluate(()=>localStorage.getItem('org_token'));
 const runtime=token=>request(org.url,'/api/organization/runtime',{token});
 const write=(body,status)=>request(org.url,'/api/me/appearance',{method:'PATCH',token:memberToken,body,status});
 const settings=page.getByRole('switch',{name:'允许成员设置个人外观'});
 const personal=member.locator('.navigation-card[href$="/organization/appearance"]');
 const openOrganization=async()=>{
  await member.goto(org.url+'/organization');
  await member.locator('.navigation-card[href$="/directory"]').waitFor();
  assert.equal(await member.locator('.navigation-card[href$="/reports"]').count(),0);
 };
 const toggle=async enabled=>{
  await settings.click();
  assert.equal(await settings.isChecked(),enabled);
  await page.getByRole('button',{name:'保存外观'}).click();
  await page.locator('.style-actions p').filter({hasText:'已保存'}).waitFor();
  assert.equal((await runtime(adminToken)).appearance.allow_personal,enabled);
 };
 const original=(await runtime(memberToken)).appearance;
 const defaults='html[data-organization-style="'+original.style+'"]';
 await openOrganization();
 await member.locator(defaults).waitFor();
 assert.equal(await personal.count(),0);
 await member.goto(org.url+'/organization/appearance');
 await member.getByText('组织暂未开放个人外观').waitFor();
 await page.goto(org.url+'/admin/appearance');
 await toggle(true);
 await openOrganization();
 await personal.click();
 await member.locator('.style-grid').waitFor();
 assert.equal(await member.getByRole('switch').count(),0);
 await member.locator('[data-style="grid"]').click();
 await member.locator('.motion-picker label').filter({hasText:'轻量'}).click();
 await member.getByRole('button',{name:'微调颜色'}).click();
 await member.getByLabel('主色色值',{exact:true}).fill('#5374ab');
 // A successful write must survive a slow or unavailable settings refresh.
 const block=route=>route.fulfill({status:503,body:''});
 await member.route('**/api/organization/runtime',block);
 try{
  await member.getByRole('button',{name:'保存外观'}).click();
  await member.getByText('已保存，仅对你的账号生效。').waitFor();
  assert.equal(await member.locator('html').getAttribute('data-organization-style'),'grid');
 }finally{await member.unroute('**/api/organization/runtime',block)}
 await member.goto(org.url+'/login');
 await member.locator('.login-form').waitFor();
 assert.equal(await member.locator('html').getAttribute('data-organization-style'),original.style);
 await member.goto(org.url+'/organization/appearance');
 await member.reload();
 const custom=member.locator('html[data-organization-style="grid"][data-motion-level="subtle"]');
 await custom.waitFor();
 const own=(await runtime(memberToken)).personal_appearance;
 assert.deepEqual(own,{version:1,style:'grid',colors:{primary:'#5374ab'},motion_level:'subtle'});
 const admin=await runtime(adminToken);
 assert.equal(admin.appearance.style,original.style);
 assert.equal(admin.personal_appearance.style,null);
 assert.equal((await runtime()).personal_appearance,null);
 const body={expected_version:1,style:'journal',colors:{}};
 await write({...body,account_id:admin.actor.id},400);
 await write({...body,allow_personal:false},400);
 await write({...body,colors:{text:'invalid'}},400);
 await write({...body,expected_version:0},409);
 await toggle(false);
 await write(body,403);
 await member.reload();
 await member.getByText('组织暂未开放个人外观').waitFor();
 await member.locator(defaults).waitFor();
 assert.equal((await runtime(memberToken)).personal_appearance,null);
 await toggle(true);
 await openOrganization();
 await custom.waitFor();
 await personal.click();
 await member.getByRole('button',{name:'跟随组织'}).click();
 await member.locator(defaults).waitFor();
 await member.getByRole('button',{name:'取消预览'}).click();
 await custom.waitFor();
 await member.getByRole('button',{name:'跟随组织'}).click();
 await member.getByRole('button',{name:'保存外观'}).click();
 await member.getByText('已恢复跟随组织。').waitFor();
 assert.equal((await runtime(memberToken)).personal_appearance.style,null);
 await write(body,409);
 await toggle(false);
 console.log('个人外观权限、账号隔离、保存、暂停与跟随组织通过');
}

export async function checkMotionLevels(page){
 const picker=page.locator('.motion-picker');
 const select=async(label,value)=>{
  await picker.locator('label').filter({hasText:label}).click();
  await page.locator('html[data-motion-level="'+value+'"]').waitFor();
  assert.ok(await picker.getByRole('radio',{name:label}).isChecked());
 };
 const save=async()=>{
  await page.getByRole('button',{name:'保存外观'}).click();
  await page.getByText('已保存，组织成员将看到新的外观。').waitFor();
 };
 const probe=()=>page.evaluate(()=>{
  // Ordinary extension markup should animate without importing application code.
  const container=document.createElement('section');
  container.innerHTML='<button>确定</button><div role="menu"></div><div class="panel"></div>';
  document.body.append(container);
  const result=[...container.children].map(el=>getComputedStyle(el).transitionDuration!=='0s');
  container.remove();
  return result;
 });
 assert.ok(await picker.getByRole('radio',{name:'丰富'}).isChecked());
 await select('关闭','off');
 assert.deepEqual(await probe(),[false,false,false]);
 await select('轻量','subtle');
 assert.deepEqual(await probe(),[true,false,false]);
 await select('标准','standard');
 assert.deepEqual(await probe(),[true,true,false]);
 await save();
 await page.reload();
 await picker.waitFor();
 assert.ok(await picker.getByRole('radio',{name:'标准'}).isChecked());
 await select('丰富','full');
 assert.deepEqual(await probe(),[true,true,true]);
 await page.getByRole('button',{name:'取消预览'}).click();
 await page.locator('html[data-motion-level="standard"]').waitFor();
 await select('丰富','full');
 await save();
 console.log('网页动效四档、普通组件继承、保存、取消预览和刷新通过');
}

const hex=rgb=>'#'+rgb.match(/\d+/g).slice(0,3).map(n=>Number(n).toString(16).padStart(2,'0')).join('');
export async function checkAppearanceSurfaces({page,org,task,event,screenshot}){
 const root=page.locator('html[data-organization-style="dusk"]');
 await page.goto(org.url+'/ai');
 await root.waitFor();
 const panel=page.locator('.assistant-workspace.is-embedded .aw-panel');
 await panel.waitFor();
 for(const width of [1600,390,1920]){
  await page.setViewportSize({width,height:width===390?844:900});
  const canvas=await panel.evaluate(node=>{
   const main=document.querySelector('.main-area'),style=getComputedStyle(main);
   return {
    inner:getComputedStyle(node).backgroundColor,outer:style.backgroundColor,
    gap:main.clientWidth-node.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight),
    overflow:document.documentElement.scrollWidth>innerWidth,
   };
  });
  assert.equal(canvas.inner,canvas.outer);
  assert.ok(Math.abs(canvas.gap)<2,JSON.stringify(canvas));
  assert.equal(canvas.overflow,false);
  if(width===390){
   const menu=await page.locator('.mobile-menu').boundingBox();
   const actions=await page.locator('.aw-header-actions').boundingBox();
   assert.ok(actions.x+actions.width<=menu.x);
  }
  if(width===1600||width===390)await screenshot('assistant-'+width);
 }
 await page.setViewportSize({width:1440,height:900});
 await page.goto(org.url+'/events/'+event.id);
 await root.waitFor();
 const row=page.locator('.event-progress-table tbody tr').filter({has:page.getByRole('combobox',{name:task.title+'进度',exact:true})});
 const editor=row.getByRole('combobox',{name:task.title+'进度',exact:true});
 const mark=page.locator('.project-task').filter({hasText:task.title}).locator('.task-mark').first();
 await editor.waitFor();
 const iconColor=await page.evaluate(()=>document.documentElement.dataset.organizationScheme==='dark'?'rgb(0, 0, 0)':'rgb(255, 255, 255)');
 for(const state of ['in_progress','done','not_needed','todo']){
  await editor.selectOption(state);
  await page.locator('.project-task').filter({hasText:task.title}).locator('.task-mark[data-task-state="'+state+'"]').first().waitFor();
  await row.and(page.locator('tr[data-task-state="'+state+'"]')).waitFor();
  await row.evaluate(el=>Promise.all(el.getAnimations({subtree:true}).map(a=>a.finished.catch(()=>{}))));
  const swatch=await row.locator('.task-state-picker').evaluate(el=>({
   dot:getComputedStyle(el.querySelector('i')).backgroundColor,ink:getComputedStyle(el).color,bg:getComputedStyle(el).backgroundColor,
  }));
  await mark.evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished.catch(()=>{}))));
  assert.equal(swatch.dot,await row.locator('.agenda-node').evaluate(el=>getComputedStyle(el).backgroundColor));
  assert.equal(swatch.dot,await mark.evaluate(el=>getComputedStyle(el).backgroundColor));
  assert.equal(await mark.evaluate(el=>getComputedStyle(el).boxShadow),'none');
  const strokes=await page.locator('.project-task .task-mark svg').evaluateAll(nodes=>nodes.map(n=>getComputedStyle(n).stroke));
  assert.deepEqual([...new Set(strokes)],[iconColor]);
  assert.ok(theme.contrast(hex(swatch.dot),hex(swatch.bg))>=3,JSON.stringify(swatch));
  assert.ok(theme.contrast(hex(swatch.ink),hex(swatch.bg))>=4.5,JSON.stringify(swatch));
  if(state==='done')await screenshot('task-progress');
 }
 await row.getByRole('button',{name:task.title,exact:true}).click();
 const board=page.locator('.task-card-conversation').first();
 await board.getByLabel('写一条留言').fill('请查看资料 https://example.org');
 await board.getByRole('button',{name:'发送',exact:true}).click();
 const message=board.locator('.task-message.mine p').last();
 await message.waitFor();
 const colors=await message.evaluate(el=>[getComputedStyle(el).color,getComputedStyle(el).backgroundColor,getComputedStyle(el.querySelector('a')).color]);
 assert.ok(theme.contrast(hex(colors[0]),hex(colors[1]))>=4.5,JSON.stringify(colors));
 assert.equal(colors[0],colors[2]);
 await screenshot('task-message');
 console.log('AI 工作区宽窄屏背景、四种进度状态与任务圆点、本人留言与链接对比度通过');
}
