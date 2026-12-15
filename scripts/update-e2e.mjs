// Pass a trusted package created with npm run package:update. Runs only in a temporary platform.
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import {execFileSync,spawn} from 'node:child_process';
import {mkdtemp,readFile,realpath,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomBytes,createHash} from 'node:crypto';
import {createServer} from 'node:net';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';

const archive=await readFile(process.argv[2]);
const tempRoot=await realpath(tmpdir());
const state=await mkdtemp(path.join(tempRoot,'org-os-release-'));
const server=createServer();
server.listen(0,'127.0.0.1');
await once(server,'listening');
const port=server.address().port;
server.close();
await once(server,'close');
const password=randomBytes(20).toString('hex');
const env={...process.env,DEPLOYMENT_STATE_DIR:state,DEPLOYMENT_PORT:String(port),DEPLOYMENT_GATEWAY_PORT:'0',
  ORG_OS_GITHUB_REPOSITORY:'example/allowed',ORG_OS_GITHUB_TOKEN:'',
  NPM_CONFIG_PREFER_OFFLINE:'true'};
const base='http://127.0.0.1:'+port;
const prefix='/api/server/updates';
let token='',child,stopped;
async function request(route,body,expected=200,extra={}){
  const response=await fetch(base+route,{method:body?'POST':'GET',headers:{
    authorization:'Bearer '+token,'content-type':Buffer.isBuffer(body)?'application/zip':'application/json',...extra
  },body:Buffer.isBuffer(body)?body:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
  const data=await response.json();
  assert.equal(response.status,expected,JSON.stringify(data));
  return data;
}
async function waitFor(check,timeout=90000){
  const end=Date.now()+timeout;
  while(Date.now()<end){
    if(child.exitCode!==null)throw Error('Unexpected supervisor exit '+child.exitCode);
    const result=await check();
    if(result)return result;
    await delay(500);
  }
  throw Error('Timed out waiting for platform in '+state);
}
async function launch(){
  child=spawn(process.execPath,['scripts/update-supervisor.mjs'],{env,stdio:'inherit',windowsHide:true});
  stopped=once(child,'exit');
  await waitFor(()=>fetch(base+'/__deployment-build').then(r=>r.ok).catch(()=>false));
}
async function login(){
  token=(await request('/api/login',{password})).token;
  return request(prefix);
}
async function waitJob(id,phase){
  let last;
  const status=await waitFor(async()=>{
    const item=JSON.parse(await readFile(path.join(state,'updates/status.json'),'utf8'));
    if(item.phase!==last){console.log(item.phase);last=item.phase;}
    return item.job?.id===id&&!item.busy?item:null;
  },2100000);
  assert.equal(status.phase,phase,JSON.stringify(status));
  await waitFor(()=>fetch(base+'/__deployment-build').then(r=>r.ok).catch(()=>false));
  return status;
}
async function stop(){
  const {instance}=await request('/__deployment-build');
  await writeFile(path.join(state,'restart-request'),instance);
  assert.equal((await Promise.race([stopped,delay(35000,[1],{ref:false})]))[0],0);
}
console.log('Isolated state',state);
execFileSync(process.execPath,['scripts/deployment.mjs','--initialize-only'],{
  env:{...env,DEPLOYMENT_ADMIN_PASSWORD:password}
});
try{
  await launch();
  await request(prefix,undefined,401);
  assert.equal((await login()).current.id,'base');
  const proof={'x-update-password':encodeURIComponent(password)};
  await request(prefix+'/github',{},401);
  await request(prefix+'/github',{repository:'other/repo',ref:'main'},400,proof);
  await request(prefix+'/rollback',{},409,proof);
  const invalid=await request(prefix+'/zip',Buffer.from('invalid'),202,proof);
  assert.equal((await waitJob(invalid.id,'failed')).current.id,'base');
  const org=await request('/api/organizations',{name:'更新验证组织',path_prefix:'update-test',quota_mib:16,max_upload_mib:8});
  const detail=()=>request('/api/organizations/'+org.id);
  await waitFor(async()=>(await detail()).phase==='running');
  const before=await request('/__deployment-build');
  const packaged=await JSZip.loadAsync(archive);
  const manifest=JSON.parse(await packaged.file(/org-os-update\.json$/)[0].async('string'));
  const compiled=manifest.format==='org-os-release-v1';
  if(compiled){
    const main=packaged.file(/apps\/api\/dist\/main\.js$/)[0].name;
    packaged.file(main,'invalid',{createFolders:false});
    const broken=await request(prefix+'/zip',await packaged.generateAsync({type:'nodebuffer',compression:'DEFLATE'}),202,proof);
    assert.equal((await waitJob(broken.id,'failed')).current.id,'base');
    assert.match(await readFile(path.join(state,'updates/build.log'),'utf8'),/预编译文件校验失败/);
  }
  const digest=createHash('sha256').update(archive).digest('hex');
  await request(prefix+'/zip',archive,400,{...proof,'x-archive-sha256':'0'.repeat(64)});
  const {id}=await request(prefix+'/zip',archive,202,{...proof,'x-archive-sha256':digest});
  await request(prefix+'/zip',Buffer.from('busy'),409,proof);
  assert.equal((await request('/__deployment-build')).instance,before.instance);
  const fresh=await waitJob(id,'succeeded');
  assert.equal(fresh.current.checksum,digest);
  assert.equal(fresh.current.prebuilt,compiled);
  if(compiled)assert.equal(fresh.current.sha,manifest.commit);
  assert.equal(fresh.current.id,id);
  assert.notEqual((await request('/__deployment-build')).instance,before.instance);
  assert.equal((await login()).current.id,id);
  assert.equal((await detail()).phase,'running');
  await stop();
  await launch();
  assert.equal((await login()).current.id,id);
  const rollback=await request(prefix+'/rollback',{},202,proof);
  assert.equal((await waitJob(rollback.id,'succeeded')).current.id,'base');
  assert.equal((await login()).previous.id,id);
  assert.equal((await detail()).phase,'running');
  // Simulate a candidate that compiled correctly but cannot start in this test installation.
  assert.match(id,/^[0-9a-f-]{36}$/);
  const trial=path.join(state,'updates','releases',id,'scripts','deployment.mjs');
  await writeFile(trial,"process.send({kind:'unhealthy'});process.on('message',()=>process.exit(1));");
  for(let run=0;run<2;run++){
    const failed=await request(prefix+'/rollback',{},202,proof);
    const result=await waitJob(failed.id,'failed');
    assert.equal(result.current.id,'base');
    assert.match(result.message,/已恢复原版本并通过检查/);
    assert.equal((await login()).current.id,'base');
    assert.equal((await detail()).phase,'running');
  }
  await stop();
}finally{
  if(child?.exitCode===null){
    try{await stop();}catch{child.kill();}
  }
}
const resolved=await realpath(state);
assert.equal(resolved,state);
assert.equal(path.dirname(resolved),tempRoot);
assert.match(path.basename(resolved),/^org-os-release-[a-zA-Z0-9]{6}$/);
await rm(resolved,{recursive:true,force:true,maxRetries:5});
console.log('Update, restart persistence, rollback and failed startup recovery passed.');
