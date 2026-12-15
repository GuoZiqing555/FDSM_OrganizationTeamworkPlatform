// Stable launcher installed with the Ubuntu service. Only the application root changes.
import {fork,spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {appendFile,mkdir,readFile,rm,statfs,unlink} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {atomicWrite} from './deployment-runtime.mjs';
import {stateDir} from './deployment-state.mjs';
import {downloadGithub,validId} from './deployment-updates.mjs';

const base=fileURLToPath(new URL('../',import.meta.url));
const dir=path.join(stateDir,'updates');
const versions=path.join(dir,'releases');
const pointer=path.join(dir,'active.json');
const statusFile=path.join(dir,'status.json');
const logFile=path.join(dir,'build.log');
const {ORG_OS_GITHUB_TOKEN:token, ...environment}=process.env;
const buildEnv=Object.fromEntries(Object.entries(environment).filter(([k])=>
  /^(PATH|PATHEXT|HOME|USERPROFILE|SYSTEMROOT|COMSPEC|TEMP|TMP|LANG|LC_.*|TZ|HTTPS?_PROXY|NO_PROXY|NODE_EXTRA_CA_CERTS|NPM_CONFIG_(REGISTRY|CACHE|PREFER_OFFLINE))$/i.test(k)));
buildEnv.NEXT_TELEMETRY_DISABLED='1';
const windows=process.platform==='win32';

async function readJson(file,fallback){
  try{return JSON.parse(await readFile(file,'utf8'));}
  catch(error){if(error.code==='ENOENT')return fallback;throw error;}
}
function releasePath(release){
  if(release.id==='base')return base;
  if(!validId(release.id))throw new Error('无效的版本目录');
  return path.join(versions,release.id);
}
await mkdir(versions,{recursive:true,mode:0o700});
const lock=new DatabaseSync(path.join(dir,'supervisor.sqlite'));
lock.exec('BEGIN EXCLUSIVE');
let active=await readJson(pointer,{current:{id:'base',source:'install'},previous:null});
let status=await readJson(statusFile,{phase:'idle',message:'尚无更新记录'});
let serving, building, busy=false, closing=false;
async function publish(phase,message,job){
  status={phase,message,busy,updatedAt:new Date().toISOString(),current:active.current,previous:active.previous,
    job:job?{id:job.id,source:job.source,repository:job.repository,ref:job.ref,sha:job.sha,checksum:job.checksum}:status.job};
  await atomicWrite(statusFile,JSON.stringify(status));
}

async function run(cwd,program,args,timeout=120000){
  if(closing)throw new Error('启动器正在退出');
  const child=spawn(program,args,{cwd,env:buildEnv,windowsHide:true,detached:!windows,stdio:['ignore','pipe','pipe']});
  let output='',diagnostics='';
  child.stdout.on('data',data=>{output=(output+data.toString()).slice(-64000);});
  child.stderr.on('data',data=>{diagnostics=(diagnostics+data.toString()).slice(-32000);});
  const cancel=()=>{
    try{if(windows)child.kill();else if(child.pid)process.kill(-child.pid,'SIGKILL');}catch{}
  };
  building={cancel};
  const timer=setTimeout(cancel,timeout);
  try{
    const code=await new Promise((resolve,reject)=>{
      child.once('error',reject);
      child.once('close',resolve);
    });
    if(code!==0){
      await appendFile(logFile,output+'\n'+diagnostics+'\n',{mode:0o600});
      throw new Error('命令执行失败，请查看 updates/build.log');
    }
    return output.trim();
  }finally{clearTimeout(timer);building=null;}
}

async function prepare(job,archive){
  if(job.source==='rollback'){
    if(!active.previous)throw new Error('没有可回退的版本');
    return active.previous;
  }
  if(job.source==='github'){
    await publish('downloading','正在从 GitHub 获取预编译发布包',job);
    Object.assign(job,await downloadGithub(job,archive,{pinned:environment.ORG_OS_GITHUB_REPOSITORY,token}));
  }
  await publish('verifying','正在校验压缩包和更新清单',job);
  if(createHash('sha256').update(await readFile(archive)).digest('hex')!==job.checksum)throw new Error('校验码不匹配');
  const cwd=releasePath(job);
  const disk=await statfs(dir);
  if(disk.bavail*disk.bsize<2*1024**3)throw new Error('可用磁盘空间不足 2 GiB');
  await run(base,windows?'python':'python3',['-I','-X','utf8','scripts/unpack-update.py',archive,cwd]);
  const node=(...args)=>run(cwd,process.execPath,args);
  const npm=(...args)=>windows
    ? run(cwd,process.execPath,[path.join(path.dirname(process.execPath),'node_modules/npm/bin/npm-cli.js'),...args],1800000)
    : run(cwd,'npm',args,1800000);
  const stamp='scripts/deployment-build.mjs';
  const manifest=await readJson(path.join(cwd,'org-os-update.json'));
  const prebuilt=manifest.format==='org-os-release-v1';
  if(job.source==='github'&&!prebuilt)throw new Error('GitHub 附件必须为预编译版');
  const before=JSON.parse(await node(stamp,'status'));
  if(prebuilt){
    if(manifest.runtime!==[process.platform,process.arch,process.versions.modules].join('/')||
       manifest.source!==before.source||manifest.buildId!==before.buildId||manifest.dependencies!==before.dependencies)
      throw new Error('更新包运行环境、构建记录或锁文件不匹配');
    job.prebuilt=true;
    job.sha=manifest.commit;
  }
  await publish('installing','正在独立目录安装锁定版本的依赖',job);
  await npm('ci','--include=dev','--include=optional','--no-audit','--no-fund');
  await node(stamp,'record-dependencies',before.dependencies);
  await publish('building',prebuilt?'正在核对预编译产物':'正在检查架构并编译 API 和网页',job);
  await node('scripts/check-architecture.mjs');
  if(!prebuilt)await npm('run','build');
  await node(stamp,'record',before.source);
  const {id,source,sha,checksum,repository,ref}=job;
  return {id,source,sha,checksum,repository,ref,tag:job.tag,prebuilt};
}

async function verify(release){
  return run(releasePath(release),process.execPath,['scripts/deployment-build.mjs','launch-check']);
}
function launch(release,source,probe=false){
  if(closing)throw new Error('启动器正在退出');
  const cwd=releasePath(release);
  const child=fork(path.join(cwd,'scripts/deployment.mjs'),[],{cwd,windowsHide:true,env:{...environment,
    DEPLOYMENT_STATE_DIR:stateDir,DEPLOYMENT_RELEASE:source,ORG_OS_INSTALL_ROOT:base,
    ORG_OS_SUPERVISED:'1',ORG_OS_PROBE:probe?'1':'0'}});
  const state={child,intentional:false,exited:false};
  serving=state;
  state.closed=new Promise(resolve=>child.once('exit',(code,signal)=>{
    state.exited=true;
    resolve();
    if(!state.intentional&&!closing){
      if(!state.stopped||code!==0)console.error('部署进程意外退出',release.id,code,signal);
      if(probe&&state.testing)return;
      closing=true;
      building?.cancel();
      process.exitCode=code===0?0:1;
    }
  }));
  state.testing=probe;
  child.on('message',msg=>{
    if(msg?.kind==='stopped')state.stopped=true;
    if(msg?.kind==='update'&&state===serving)void update(state,msg);
  });
  return state;
}
async function stop(state){
  if(!state||state.exited)return;
  state.intentional=true;
  if(state.child.connected)state.child.send({kind:'stop'},()=>{});
  else state.child.kill('SIGTERM');
  const timer=setTimeout(()=>state.child.kill('SIGKILL'),30000);
  try{await state.closed;}finally{clearTimeout(timer);}
}
async function checkCandidate(state,source){
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>finish(false),180000);
    function finish(ok){
      clearTimeout(timer);
      state.child.off('message',receive);
      if(ok)resolve();else reject(new Error('新服务未通过启动检查'));
    }
    function receive(msg){
      if(msg?.kind==='healthy'||msg?.kind==='unhealthy')finish(msg.kind==='healthy'&&msg.source===source);
    }
    state.child.on('message',receive);
    state.closed.then(()=>finish(false));
  });
}
// Do not report a rollback until the restored services have actually answered.
async function recover(release,source,job){
  await publish('recovering','新版启动失败，正在恢复并检查上一个版本',job);
  for(let attempt=1;attempt<=2&&!closing;attempt++){
    if(attempt===2)await new Promise(resolve=>setTimeout(resolve,2000));
    if(closing)return;
    const restored=launch(release,source,true);
    try{
      await checkCandidate(restored,source);
      if(restored.exited)throw new Error('原版本意外退出');
      restored.testing=false;
      return;
    }catch(error){
      await stop(restored);
      console.error('恢复检查失败',attempt,error.message);
    }
  }
  if(!closing){
    process.exitCode=1;
    throw new Error('恢复原版本后健康检查仍然失败');
  }
}

async function discard(id){
  // Never remove the install tree or either retained release.
  if(!validId(id)||[active.current.id,active.previous?.id].includes(id))return;
  await rm(path.join(versions,id),{recursive:true,force:true,maxRetries:3});
}

async function update(state,job){
  const reply=error=>state.child.send({kind:'accepted',id:job.id,error},()=>{});
  if(busy||closing||!validId(job.id)||!['github','zip','rollback'].includes(job.source))
    return reply('已有更新任务或请求无效');
  busy=true;
  const archive=path.join(dir,job.id+'.zip');
  let switched=false,committed=false,accepted=false,retired;
  try{
    await publish('queued','已接受更新任务',job);
    reply();
    accepted=true;
    const candidate=await prepare(job,archive);
    const source=await verify(candidate);
    // Ensure the fallback is bootable before taking the current service offline.
    const fallback=await verify(active.current);
    await publish('switching','正在重启总后台并检查网页和已启用组织',job);
    await stop(state);
    switched=true;
    if(closing)return;
    try{
      const trial=launch(candidate,source,true);
      await checkCandidate(trial,source);
      if(trial.exited||closing)throw new Error('候选版本已退出');
      const next={current:candidate,previous:active.current};
      await atomicWrite(pointer,JSON.stringify(next));
      retired=active.previous?.id;
      active=next;
      committed=true;
      trial.testing=false;
      if(trial.exited)throw new Error('新服务意外退出');
    }catch(error){
      await stop(serving);
      if(!closing)await recover(active.current,committed?source:fallback,job);
      throw error;
    }
    busy=false;
    await publish('succeeded',job.source==='rollback'?'已切换至上一版本':'更新完成，服务已通过启动检查',job);
    serving.child.send({kind:'result',id:job.id,source:job.source,result:'succeeded'},()=>{});
  }catch(error){
    const phase=status.phase;
    busy=false;
    if(!accepted&&state.child.connected)reply('更新任务无法启动');
    await appendFile(logFile,new Date().toISOString()+' '+phase+' '+error.message+'\n',{mode:0o600}).catch(()=>{});
    if(!closing){
      const reason={
        downloading:'下载失败，请核对 GitHub 仓库、版本、令牌与服务器网络',
        verifying:'校验失败，请检查 ZIP 格式、系统架构、Node 版本和可用磁盘空间',
        installing:'依赖安装失败，请检查锁文件和 npm 连接',
        building:'构建失败，请检查源码和构建日志',
      }[phase]??'更新准备失败';
      const detail=switched
        ? serving.exited?'无法恢复服务，请检查系统服务日志':'启动检查失败，已恢复原版本并通过检查'
        : reason+'。原版本仍在运行';
      await publish('failed',detail+'。详情见服务器 updates/build.log',job);
      if(serving.child.connected)serving.child.send({kind:'result',id:job.id,source:job.source,result:'failed'},()=>{});
    }
  }finally{
    await unlink(archive).catch(()=>{});
    await discard(committed?retired:job.id).catch(error=>console.error('清理临时版本失败',error.code));
  }
}

for(const signal of ['SIGTERM','SIGINT'])process.once(signal,()=>{
  closing=true;
  building?.cancel();
  void stop(serving);
});
if(status.busy)await publish('interrupted','前次更新中断，启动最后已确认的版本');
else await publish(status.phase,status.message);
let initialSource;
try{
  initialSource=await verify(active.current);
}catch(error){
  if(!active.previous||closing)throw error;
  initialSource=await verify(active.previous);
  active={current:active.previous,previous:null};
  await atomicWrite(pointer,JSON.stringify(active));
  await publish('failed','启动时构建校验未通过，已选择上一个可用版本');
}
launch(active.current,initialSource);
