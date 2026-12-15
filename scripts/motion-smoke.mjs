import assert from 'node:assert/strict';

// Inspect actual keyframes at the next paint, independent of transport latency.
async function sample(page,selector,action){
 await page.evaluate(selector=>{
  window.motionFrames=new Promise(resolve=>{
   document.addEventListener('click',()=>requestAnimationFrame(()=>requestAnimationFrame(()=>{
    const element=document.querySelector(selector);
    resolve(element?.getAnimations().flatMap(a=>a.effect.getKeyframes().map(({opacity,translate,scale,transform})=>
      ({opacity,translate,scale,transform})))??[]);
   })),{capture:true,once:true});
  });
 },selector);
 await action();
 return page.evaluate(()=>window.motionFrames);
}

export async function checkTabs(page){
 const tab=name=>page.getByRole('button',{name,exact:true}).click();
 const frames=await sample(page,'.style-tabs .motion-underline',()=>tab('经典配色'));
 assert.ok(frames.some(f=>f.translate?.startsWith('-')||f.transform?.startsWith('translate(-')),JSON.stringify(frames));
 await tab('设计风格');
 await page.locator('.style-grid').waitFor();
}

export async function checkCalendar(page,enabled=true){
 const next=page.getByRole('button',{name:'下个月'});
 const previous=page.getByRole('button',{name:'上个月'});
 const heading=page.locator('.calendar-toolbar h2');
 const initial=await heading.textContent();
 const dates='.calendar-dates';
 await page.locator('html[data-motion="'+(enabled?'on':'off')+'"]').waitFor();
 const frames=await sample(page,dates,()=>next.click());
 assert.notEqual(await heading.textContent(),initial);
 if(!enabled){
  assert.deepEqual(frames,[]);
  return;
 }
 assert.ok(frames.some(f=>f.translate?.startsWith('12px')||f.transform?.startsWith('translateX(12px')||f.transform?.startsWith('translate(12px')),JSON.stringify(frames));
 assert.deepEqual(await sample(page,dates,()=>previous.press('Enter')),[]);
 assert.equal(await heading.textContent(),initial);
 await page.emulateMedia({reducedMotion:'reduce'});
 const reduced=await sample(page,dates,()=>previous.click());
 assert.ok(reduced.length&&reduced.every(f=>f.opacity&&!f.translate&&!f.scale&&!f.transform),JSON.stringify(reduced));
 await page.emulateMedia({reducedMotion:'no-preference'});
 await next.click();
 await next.click({clickCount:3});
 await previous.click({clickCount:3});
 assert.equal(await heading.textContent(),initial);
}

export async function checkDrawer(page){
 const menu=page.locator('.mobile-menu');
 const sidebar=page.locator('.sidebar');
 const main=page.locator('main.main-area');
 await page.setViewportSize({width:390,height:844});
 await sidebar.waitFor({state:'hidden'});
 const frames=await sample(page,'.sidebar',()=>menu.click());
 assert.ok(frames.some(f=>f.transform?.includes('translateX')),JSON.stringify(frames));
 assert.equal(await main.evaluate(el=>el.inert),true);
 await page.mouse.click(355,450);
 assert.equal(await menu.getAttribute('aria-expanded'),'false');
 await menu.click();
 await page.keyboard.press('Escape');
 assert.equal(await menu.evaluate(el=>document.activeElement===el),true);
 assert.equal(await main.evaluate(el=>el.inert),false);
 await sidebar.waitFor({state:'hidden'});
 await menu.click();
 await page.setViewportSize({width:1440,height:900});
 await page.locator('main.main-area:not([inert])').waitFor();
 await sidebar.waitFor();
 assert.equal(await menu.getAttribute('aria-expanded'),'false');
}

export async function checkGuide(page,next){
 const frames=await sample(page,'.creating .guide-title>div',next);
 assert.ok(frames.some(f=>f.translate?.startsWith('12px')||f.transform?.startsWith('translateX(12px')||f.transform?.startsWith('translate(12px')),JSON.stringify(frames));
}
