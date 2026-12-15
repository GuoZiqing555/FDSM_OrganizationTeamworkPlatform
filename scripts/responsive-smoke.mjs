import assert from 'node:assert/strict';

// Exercise the same data and editors after split-view resizing or rotation.
export async function checkResponsiveWorkspace({page,org,event,task}) {
 const resize=async(width,height)=>{
  await page.setViewportSize({width,height});
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
  const overflow=await page.evaluate(()=>[document.documentElement,...document.querySelectorAll('.event-table-scroll,.workspace-dialog,.home-calendar')]
   .filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>[el.className||'page',el.clientWidth,el.scrollWidth]));
  assert.deepEqual(overflow,[],width+'px horizontal overflow '+JSON.stringify(overflow));
 };
 const calendar='**/api/calendar';
 const date=await page.evaluate(()=>{
  const now=new Date();
  return now.getFullYear()+'-'+String(now.getMonth()+1).padStart(2,'0')+'-12';
 });
 const dated=Array.from({length:4},(_,i)=>({id:'demo-'+i,type:'task',workflow_state:'in_progress',date,label:'工作安排 '+(i+1)}));
 await page.route(calendar,route=>route.fulfill({json:{dated,pending:[]}}));
 try {
  await page.setViewportSize({width:390,height:844});
  await page.goto(org.url+'/');
  const day=page.getByRole('button',{name:date+' · 查看全部 4 项'});
  await day.waitFor();
  assert.equal(await day.locator('.calendar-ddl-dot').count(),3);
  await day.click();
  await page.locator('.calendar-more-list a').last().waitFor();
  assert.equal(await page.locator('.calendar-more-list a').count(),4);
  await page.keyboard.press('Escape');
  await page.locator('.calendar-more-list').waitFor({state:'hidden'});
  await resize(820,1180);
  assert.ok(await day.locator('.calendar-day-name').first().isVisible());
  assert.ok((await page.locator('.sidebar').boundingBox()).width<=100);
  await resize(1440,900);
  assert.equal(await day.isVisible(),false);
  await page.locator('.calendar-more').first().waitFor();
 } finally {await page.unroute(calendar)}
 await page.goto(org.url+'/events/'+event.id);
 const row=page.locator('.event-progress-table tbody tr').filter({has:page.getByRole('combobox',{name:task.title+'进度',exact:true})});
 await row.waitFor();
 await page.locator('.project-breadcrumb [aria-current]').evaluate(el=>el.textContent='春季校园文化节开幕式暨志愿者培训与现场服务安排'.repeat(3));
 for(const [width,height] of [[320,640],[390,844],[701,480],[768,1024],[781,510],[820,1180],[1024,768],[1440,900]]){
  await resize(width,height);
  const cells=await row.evaluate(tr=>Array.from(tr.cells,cell=>{
   const rect=cell.getBoundingClientRect();
   return rect.width>0&&rect.left>=0&&rect.right<=innerWidth+1;
  }));
  assert.deepEqual(cells,[true,true,true,true,true],width+'px task cells');
  const band=await row.evaluate(tr=>{
   const th=tr.closest('tbody').querySelector('th[scope=rowgroup]');
   const rect=th.getBoundingClientRect();
   // A collapsed table border contributes half a pixel at the edge of the first group.
   return {fill:getComputedStyle(th).backgroundColor,fullWidth:Math.abs(rect.width-tr.closest('table').getBoundingClientRect().width)<2,compact:Math.abs(rect.height-28)<=0.5};
  });
  assert.deepEqual(band,{fill:'rgb(243, 247, 250)',fullWidth:true,compact:true},width+'px category band');
 }
 await resize(390,844);
 await row.getByRole('combobox').selectOption('in_progress');
 const mark=page.locator('.project-task').filter({hasText:task.title}).locator('.task-mark[data-task-state="in_progress"]').first();
 await mark.waitFor();
 await row.and(page.locator('tr[data-task-state="in_progress"]')).waitFor();
 await row.evaluate(el=>Promise.all(el.getAnimations({subtree:true}).map(a=>a.finished.catch(()=>{}))));
 await mark.evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished.catch(()=>{}))));
 assert.equal(await row.locator('.task-state-picker i').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(247, 181, 61)');
 assert.equal(await mark.evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(247, 181, 61)');
 assert.equal(await mark.evaluate(el=>getComputedStyle(el).boxShadow),'none');
 await row.getByRole('button',{name:task.title,exact:true}).click();
 const modal=page.locator('.task-dialog');
 await modal.waitFor();
 for(const [width,height] of [[320,640],[844,390],[820,1180]]){
  await resize(width,height);
  const box=await modal.boundingBox();
  assert.ok(box.x>=0&&box.y>=0&&box.x+box.width<=width&&box.y+box.height<=height,JSON.stringify(box));
 }
 console.log('手机日历、平板导航、进度表、经典任务色及横竖屏弹窗通过');
}
