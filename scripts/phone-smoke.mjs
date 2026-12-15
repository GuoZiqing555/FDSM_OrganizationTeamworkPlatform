import assert from 'node:assert/strict';

export async function checkPhoneWorkspace({browser,page,org,event,task}){
 const mobile=await browser.newPage({isMobile:true,hasTouch:true,viewport:{width:390,height:844}});
 mobile.setDefaultTimeout(12000);
 try {
  await mobile.addInitScript(value=>localStorage.setItem('org_token',value),
    await page.evaluate(()=>localStorage.getItem('org_token')));
  const touch=await mobile.context().newCDPSession(mobile);
  const swipe=async(selector,dx,dy)=>{
   const {x,y,width,height}=await mobile.locator(selector).boundingBox();
   const send=(type,touchPoints)=>touch.send('Input.dispatchTouchEvent',{type,touchPoints});
   const point=i=>[{x:x+width/2+dx*i,y:y+height/2+dy*i}];
   await send('touchStart',point(0));
   for(const i of [.25,.5,.75,1]){
    await mobile.waitForTimeout(50);
    await send('touchMove',point(i));
   }
   await mobile.waitForTimeout(100);
   await send('touchEnd',[]);
  };
  const tabs=mobile.locator('.phone-tabs');
  await mobile.goto(org.url+'/');
  await tabs.waitFor();
  // Older embedded engines can drop a nested type selector and subsequent rules.
  const nested=await mobile.evaluate(()=>Array.from(document.styleSheets).flatMap(sheet=>{
   if(sheet.href&&new URL(sheet.href).origin!==location.origin)return [];
   const inspect=rules=>Array.from(rules).flatMap(rule=>{
    if(rule.selectorText?.includes('[data-phone]')&&Array.from(rule.cssRules||[]).some(child=>child.selectorText))return [rule.selectorText];
    return rule.cssRules?inspect(rule.cssRules):[];
   });
   return inspect(sheet.cssRules);
  }));
  assert.deepEqual(nested,[],'Phone layout must not require native CSS nesting');
  const today=mobile.locator('.phone-week [aria-current=date][aria-pressed=true]');
  await today.waitFor();
  await mobile.setViewportSize({width:844,height:390});
  const assistant=mobile.locator('.aw-fab');
  if(await assistant.isVisible()){
   const box=await assistant.boundingBox();
   assert.ok(box.x>700&&box.y<8,'landscape shortcut must stay in the top right');
  }
  await mobile.setViewportSize({width:390,height:844});
  await mobile.waitForFunction(()=>innerWidth===390);
  await swipe('.phone-week',-104,0);
  await today.waitFor({state:'detached'});
  // Allow Chromium to finish the previous touch sequence before the next tap.
  await mobile.waitForTimeout(600);
  await mobile.getByRole('button',{name:'回今天'}).tap();
  await today.waitFor();
  await mobile.getByRole('button',{name:'月历',exact:true}).tap();
  await mobile.locator('.phone-month .home-calendar').waitFor();
  await mobile.keyboard.press('Escape');
  await tabs.getByRole('button',{name:'更多'}).tap();
  await mobile.locator('.phone-more[open]').waitFor();
  await mobile.evaluate(()=>Promise.all(document.querySelector('.phone-more').getAnimations().map(a=>a.finished)));
  await swipe('.phone-more .phone-grip',0,112);
  await mobile.locator('.phone-more').waitFor({state:'hidden'});
  await tabs.getByRole('link',{name:'工作台'}).tap();
  const toggle=mobile.locator('.project-filters .phone-filter');
  await toggle.tap();
  const term=mobile.locator('.project-filters select').first();
  await term.waitFor();
  await toggle.tap();
  await term.waitFor({state:'hidden'});
  await mobile.locator('.phone-segments button').last().tap();
  assert.equal(await mobile.locator('.project-group').count(),1);
  await mobile.goto(org.url+'/events/'+event.id);
  const actions=mobile.locator('.project-heading-actions');
  await actions.locator('.phone-tools').tap();
  assert.ok(await actions.locator(':scope > :is(button,a):visible').count()>3);
  const row=mobile.locator('.event-progress-table tbody tr[data-task-state]').filter({hasText:task.title});
  const owner=row.locator('button.phone-owners');
  const band=mobile.locator('.event-task-group-heading th').first();
  await band.waitFor();
  assert.equal(Math.round((await band.boundingBox()).height),28);
  const icons=mobile.locator('.project-task .task-mark svg');
  await icons.first().waitFor();
  assert.ok(await icons.evaluateAll(nodes=>nodes.every(n=>getComputedStyle(n).stroke==='rgb(255, 255, 255)')));
  const sheet=mobile.locator('.phone-people-sheet:visible');
  const member=sheet.getByRole('checkbox',{name:/关联普通成员/});
  const saved=()=>mobile.waitForResponse(r=>r.url().endsWith('/api/tasks/'+task.id)&&r.request().method()==='PATCH'&&r.ok());
  await owner.tap();
  await sheet.getByText('显示全部人员').tap();
  await member.check();
  await mobile.keyboard.press('Escape');
  await sheet.waitFor({state:'hidden'});
  await owner.tap();
  await sheet.getByText('显示全部人员').tap();
  assert.equal(await member.isChecked(),false);
  await member.check();
  await Promise.all([saved(),sheet.getByRole('button',{name:/完成/}).tap()]);
  await owner.filter({hasText:'普通成员'}).waitFor();
  const month=row.getByLabel(task.title+'截止月'),day=row.getByLabel(task.title+'截止日');
  await month.fill('03');
  await day.fill('08');
  await Promise.all([saved(),day.blur()]);
  await owner.waitFor();
  const notes=row.locator('textarea').first();
  const addNote=row.locator('.phone-add-note');
  await addNote.waitFor();
  for(const width of [320,375,412,390]){
   await mobile.setViewportSize({width,height:844});
   const [person,edit,deadline]=await Promise.all([owner,addNote,row.locator('.event-task-deadline')].map(el=>el.boundingBox()));
   assert.ok(edit.width>=44&&edit.height>=44,'Description action needs a full touch target');
   assert.ok(person.x+person.width<=edit.x+1&&edit.x+edit.width<=deadline.x+1,'Progress row controls overlap');
   for(const item of [person,deadline])assert.ok(Math.abs(item.y+item.height/2-edit.y-edit.height/2)<2,'Progress row controls must share a line');
  }
  await addNote.tap();
  await notes.blur();
  await addNote.tap();
  await notes.fill('确认签到安排');
  await Promise.all([saved(),notes.blur()]);
  await mobile.reload();
  await owner.filter({hasText:'普通成员'}).waitFor();
  assert.equal(await month.inputValue(),'03');
  assert.equal(await day.inputValue(),'08');
  assert.equal(await notes.inputValue(),'确认签到安排');
  await mobile.goto(org.url+'/events/'+event.id+'?task='+task.id);
  await mobile.locator('.task-dialog').waitFor();
  const assigned=mobile.locator('.task-dialog-header button.phone-owners').filter({hasText:'普通成员'});
  await assigned.tap();
  await sheet.getByText('显示全部人员').tap();
  assert.ok(await member.isChecked());
  await mobile.keyboard.press('Escape');
  await sheet.waitFor({state:'hidden'});
  await assigned.waitFor();
  await mobile.locator('.task-dialog').evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished)));
  for(const [width,height] of [[320,640],[844,390],[390,844]]){
   await mobile.setViewportSize({width,height});
   await mobile.waitForFunction(w=>innerWidth===w, width);
   await mobile.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
   await tabs.waitFor();
   const box=await mobile.locator('.task-dialog').boundingBox();
   assert.ok(box.x>=0&&box.y>=0&&box.x+box.width<=width&&box.y+box.height<=height+1,JSON.stringify(box));
  }
  await mobile.setViewportSize({width:1024,height:768});
  await tabs.waitFor({state:'detached'});
  await mobile.locator('.task-dialog').waitFor();
  await mobile.setViewportSize({width:375,height:844});
  await mobile.goto(org.url+'/organization');
  const cards=mobile.locator('.navigation-cards .navigation-card');
  await cards.first().waitFor();
  for(const width of [320,375,390,412]){
   await mobile.setViewportSize({width,height:844});
   const fits=await cards.evaluateAll(items=>items.every(item=>{
    const box=selector=>item.querySelector(selector).getBoundingClientRect();
    const title=box('h2'),copy=box('p'),arrow=box('.navigation-card-arrow');
    return copy.width>item.clientWidth/2&&Math.abs(copy.left-title.left)<1&&copy.top>=title.bottom-1&&copy.right<=arrow.left+1;
   }));
   assert.ok(fits,'Navigation copy must use the middle track at '+width+'px');
  }
  console.log('触屏周历、底部导航、下滑关闭、工作台筛选、活动操作、负责人选择、进度表编辑和旋转通过');
 } finally {await mobile.close();}
}
