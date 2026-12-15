import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

// Keep the browser cache enabled. A routed Playwright page would bypass it.
export async function checkLoginStartup({browser,org,configure}){
 const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 const workspaceRequests=[];
 page.on('request',req=>{
  if(/\/api\/(calendar|projects|notifications\/unread-count)$/.test(req.url()))workspaceRequests.push(req.url());
 });
 const image=async()=>{
  const {login_image_url:url}=await (await page.request.get(org.url+'/api/organization/brand')).json();
  const res=await page.request.get(org.url+url);
  assert.equal(res.headers()['content-type'],'image/jpeg');
  assert.match(res.headers()['cache-control'],/immutable/);
  assert.equal((await res.body()).subarray(0,3).toString('hex'),'ffd8ff');
  return url;
 };
 try{
  const upload=async name=>configure({login:{image_mode:'custom'},
   login_image_data:await readFile(new URL('../apps/web/public/brand/'+name,import.meta.url),'base64')});
  await upload('homepage-bg.png');
  const first=await image();
  await page.goto(org.url+'/?tab=mine#tasks',{waitUntil:'commit'});
  await page.locator('.login-form').waitFor();
  assert.equal(await page.getByRole('link',{name:'激活初始管理员'}).count(),0);
  assert.equal(new URL(page.url()).searchParams.get('next'),'/?tab=mine#tasks');
  assert.match(await page.locator('.login-page').evaluate(el=>getComputedStyle(el,'::before').backgroundImage),/linear-gradient/);
  await page.setViewportSize({width:320,height:560});
  assert.ok(await page.locator('.login-form [type=submit],.login-form button').first().evaluate(el=>el.getBoundingClientRect().bottom<=innerHeight));
  await page.setViewportSize({width:390,height:844});
  const used=async url=>page.evaluate(async url=>{
   const img=new Image();img.src=url;await img.decode();
   return performance.getEntriesByType('resource').filter(r=>r.name.endsWith(url)).map(r=>r.transferSize);
  },url);
  assert.ok((await used(first)).some(size=>size>0));
  // Chromium 102 reports the original transferSize even for memory cache hits.
  // Track the actual cache events for every request for this image on the next page.
  const network=await page.context().newCDPSession(page);
  await network.send('Network.enable');
  const requests=[],hits=new Set();
  network.on('Network.requestServedFromCache',({requestId})=>hits.add(requestId));
  network.on('Network.responseReceived',({requestId,response})=>{
   if(response.url!==new URL(first,org.url).href)return;
   requests.push(requestId);
   if(response.fromDiskCache)hits.add(requestId);
  });
  await page.goto(org.url+'/login?activate=1');
  await page.locator('.login-form').waitFor();
  await page.getByLabel('用户名').waitFor();
  assert.equal(await page.getByLabel('组织激活码').count(),0);
  assert.equal(await page.getByRole('button',{name:'激活并登录'}).count(),0);
  const cached=await used(first);
  const cacheHit=requests.length>0&&requests.every(id=>hits.has(id));
  assert.ok(cached.length&&(cached.every(size=>size===0)||cacheHit),JSON.stringify(cached));
  await network.detach();
  await upload('guan-logo.png');
  const second=await image();
  assert.notEqual(first,second);
  await page.evaluate(()=>localStorage.setItem('org_token','expired'));
  await page.goto(org.url+'/projects?tab=all',{waitUntil:'commit'});
  await page.locator('.login-form').waitFor();
  assert.equal(new URL(page.url()).searchParams.get('next'),'/projects?tab=all');
  assert.equal(await page.evaluate(()=>localStorage.getItem('org_token')),null);
  assert.ok((await used(second)).some(size=>size>0));
  assert.deepEqual(workspaceRequests,[]);
  console.log('未登录与过期跳转、JPG 转换、手机渐变、缓存复用与换图更新通过');
 }finally{await page.close()}
}
