import {spawn} from 'node:child_process';
import {createServer as createHttpServer} from 'node:http';
import {mkdir, open, rename, stat, writeFile} from 'node:fs/promises';
import {once} from 'node:events';
import {createServer} from 'node:net';
import {createHash, randomBytes} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import path from 'node:path';
import {tenantGateway} from './deployment-gateway.mjs';

const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const bootHook='data:text/javascript,process.on("disconnect",()=>{if(process.env.ORG_ID){setTimeout(()=>process.exit(0),3500)}else{process.exit(0)}})';
const childEnvironment=Object.fromEntries(Object.entries(process.env).filter(([key])=>
  /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|SYSTEMDRIVE|LANG|LC_.*|TZ)$/i.test(key)));
const startupProblem=(service,code,message,retry=true)=>Object.assign(new Error(message),{service,code,retry});
function checkStarting(state){
  state.abort.signal.throwIfAborted();
  if(state.childProblem)throw state.childProblem;
}
async function waitForApiPort(state,port){
  for(let tries=0;tries<12;tries++){
    checkStarting(state);
    const free=await new Promise(resolve=>{
      const probe=createServer().once('error',()=>resolve(false));
      probe.listen(port,'127.0.0.1',()=>probe.close(()=>resolve(true)));
    });
    if(free)return;
    await delay(350,undefined,{signal:state.abort.signal});
  }
  throw startupProblem('api','EADDRINUSE',`API 端口 ${port} 已被占用。请检查是否有其他服务占用端口。`);
}
function whileStarting(state,startWork){
  checkStarting(state);
  const work=startWork();
  const signal=state.abort.signal;
  let stop;
  const cancelled=new Promise((_,reject)=>{
    stop=()=>reject(signal.reason);
    signal.addEventListener('abort',stop,{once:true});
  });
  return Promise.race([work,cancelled]).finally(()=>signal.removeEventListener('abort',stop));
}

export async function atomicWrite(file,data){
  const temporary=file+'.'+randomBytes(8).toString('hex')+'.tmp';
  await writeFile(temporary,data,{mode:0o600,flag:'wx'});
  await publishRename(temporary,file);
}

export async function publishRename(source,target){
  // A freshly written file or snapshot directory can be held briefly by Windows indexing.
  for(let attempt=0;;attempt++){
    try{await rename(source,target);return;}
    catch(error){
      if(process.platform!=='win32'||attempt===4||!['EPERM','EBUSY','EACCES'].includes(error.code))throw error;
      await pause(75*2**attempt);
    }
  }
}

export function organizationRuntime(root,stateDir,origin,readSecrets,record){
  const runtimes=new Map();
  let frontend;
  const folder=id=>path.join(stateDir,'organizations',id);
  const dataFolder=org=>path.join(folder(org.id),org.data_slot||'data');
  const originFor=(org,kind)=>'http://127.0.0.1:'+org[kind+'_port'];
  const phase=org=>runtimes.get(org.id)?.phase??'stopped';
  const runState=(id,base)=>({id,base,phase:'starting',children:[],abort:new AbortController(),attempt:1,stage:'准备组织服务'});
  const status=org=>{
    const state=runtimes.get(org.id);
    return {phase:phase(org),startup_stage:state?.phase==='starting'?state.stage:null,
      startup_attempt:state?.phase==='starting'?state.attempt:null,runtime_error:state?.phase==='failed'?state.problem.message:null};
  };
  async function apply(org,notifications=readSecrets(org).notifications){
    const base=folder(org.id);
    await mkdir(base,{recursive:true,mode:0o700});
    const settings=org.settings;
    if(settings.logo_data)await atomicWrite(path.join(base,'settings.json.png'),Buffer.from(settings.logo_data,'base64'));
    const {logo_data,login_image_data,ai,...publicSettings}=settings;
    if(login_image_data){
      await atomicWrite(path.join(base,'settings.json.login-image'),Buffer.from(login_image_data,'base64'));
    }
    if(notifications)await atomicWrite(path.join(base,'notification-channels.json'),JSON.stringify(notifications));
    await atomicWrite(path.join(base,'settings.json'),JSON.stringify({...publicSettings,logo:!!logo_data}));
  }

  function frontendAddress(){
    if(frontend?.phase==='failed')return frontend.cleanup.then(()=>frontendAddress());
    if(frontend)return frontend.address;
    const state=runState(null,stateDir);
    frontend=state;
    state.address=startAttempts(state,async()=>{
      const probe=createServer();
      const listening=once(probe,'listening');
      probe.listen(0,'127.0.0.1');
      await listening;
      const address=probe.address();
      await new Promise(resolve=>probe.close(resolve));
      checkStarting(state);
      await processFor(state,'web',[path.join(root,'node_modules','next','dist','bin','next'),'start','-H','127.0.0.1','-p',String(address.port)],
        path.join(root,'apps','web'),{...childEnvironment,NODE_ENV:'production',NEXT_TELEMETRY_DISABLED:'1',ORG_FRONTEND_ONLY:'1'});
      const url='http://127.0.0.1:'+address.port;
      await ready(state,url+'/login','web',90000);
      return url;
    });
    return state.address;
  }

  async function processFor(state,name,args,cwd,env){
    checkStarting(state);
    const log=path.join(state.base,name+'.log');
    if((await stat(log).catch(()=>null))?.size>5*1024**2)await rename(log,log+'.previous');
    const fd=await open(log,'a',0o600);
    let started;
    try{
      checkStarting(state);
      const child=spawn(process.execPath,['--import',bootHook,...args],{cwd,env,windowsHide:true,stdio:['ignore',fd.fd,fd.fd,'ipc']});
      state.children.push(child);
      const label=name==='api'?'组织 API':'共享网页';
      child.on('error',error=>childFailed(state,startupProblem(name,error.code||'SPAWN',`${label}无法启动（${error.code||'SPAWN'}），请查看运行日志。`,error.code!=='ENOENT')));
      child.once('exit',(code,signal)=>childFailed(state,startupProblem(name,'PROCESS_EXIT',`${label}进程退出（${signal||code}），请查看运行日志。`)));
      started=once(child,'spawn',{signal:state.abort.signal});
      started.catch(()=>{});
    }finally{await fd.close();}
    await started;
  }

  function childFailed(state,problem){
    if(state.releasing)return;
    if(state.phase==='starting')state.childProblem??=problem;
    else if(state.phase==='running')void fail(state,problem);
  }

  function fail(state,problem){
    if(!['starting','running'].includes(state.phase))return state.cleanup;
    state.phase='failed';
    state.problem=problem;
    record('runtime_failed',state.id,{service:problem.service,reason:problem.code,attempt:state.attempt});
    state.cleanup=release(state).catch(error=>console.error('组织服务停止失败',error.code||error.name)).finally(()=>{
      if(frontend===state)frontend=null;
    });
    return state.cleanup;
  }

  async function ready(state,address,service,timeout,marker){
    const deadline=Date.now()+timeout;
    while(Date.now()<deadline){
      checkStarting(state);
      try{
        const response=await fetch(address,{signal:AbortSignal.any([state.abort.signal,AbortSignal.timeout(1800)]),redirect:'error'});
        const matched=response.ok&&(!marker||(await response.json()).startup_id===marker);
        if(!response.bodyUsed)await response.body?.cancel();
        if(matched)return;
      }catch{}
      await delay(400,undefined,{signal:state.abort.signal});
    }
    throw startupProblem(service,'READY_TIMEOUT',service==='api'?'数据库初始化或 API 就绪检查超时，请查看 API 运行日志。':'共享网页就绪检查超时，请查看网页运行日志。');
  }

  async function startAttempts(state,launch){
    for(let attempt=1;attempt<=2;attempt++){
      state.attempt=attempt;
      try{
        checkStarting(state);
        const result=await launch();
        checkStarting(state);
        state.phase='running';
        return result;
      }catch(error){
        if(state.abort.signal.aborted)throw error;
        const problem=state.childProblem??(error.service?error:startupProblem(state.id?'startup':'web',error.code||'STARTUP',
          `无法初始化${state.id?'组织服务':'共享网页'}（${error.code||'STARTUP'}），请查看运行日志。`,['EADDRINUSE','EBUSY','EPERM','EAGAIN'].includes(error.code)));
        if(attempt===2||!problem.retry){await fail(state,problem);throw problem;}
        state.stage='正在清理并重试';
        record('runtime_retry',state.id,{service:problem.service,reason:problem.code,attempt});
        try{await release(state);}catch{
          const cleanup=startupProblem(problem.service,'STOP_FAILED','上一次服务进程尚未退出，请查看运行日志。',false);
          await fail(state,cleanup);throw cleanup;
        }
        state.childProblem=null;
        await delay(700,undefined,{signal:state.abort.signal});
      }
    }
  }

  async function launch(org,state){
    const base=state.base;
    state.stage='检查本机端口';
    const gateway=createHttpServer(tenantGateway({phase,apiAddress:org=>originFor(org,'api'),frontendAddress},()=>org));
    gateway.requestTimeout=0;
    state.gateway=gateway;
    gateway.on('error',error=>childFailed(state,startupProblem('gateway',error.code||'GATEWAY',error.code==='EADDRINUSE'?
      `组织网页端口 ${org.web_port} 已被占用。`:'组织网页入口异常，请查看运行日志。')));
    const bound=once(gateway,'listening',{signal:state.abort.signal});
    gateway.listen(org.web_port,'127.0.0.1');
    await bound;
    await waitForApiPort(state,org.api_port);
    state.stage='初始化数据库和 API';
    await mkdir(path.join(base,'tmp'),{recursive:true});
    const secrets=readSecrets(org);
    const marker=randomBytes(16).toString('hex');
    const env={...childEnvironment,TEMP:path.join(base,'tmp'),TMP:path.join(base,'tmp'),TMPDIR:path.join(base,'tmp')};
    await processFor(state,'api',[path.join(root,'apps','api','dist','main.js')],root,{
      ...env,NODE_ENV:'local',PORT:String(org.api_port),API_HOST:'127.0.0.1',WEB_ORIGIN:originFor(org,'web'),
      DATA_DIR:dataFolder(org),JWT_SECRET:secrets.jwt,BOOTSTRAP_ADMIN_PASSWORD:secrets.bootstrap,
      ORG_ID:org.id,ORG_MANAGED_SETTINGS:path.join(base,'settings.json'),ORG_DEPLOYMENT_ORIGIN:origin,
      ORG_NOTIFICATION_CONFIGURATION:path.join(base,'notification-channels.json'),
      ORG_STARTUP_ID:marker,
      ORG_BRIDGE_SECRET:secrets.bridge,ORG_ACTIVATION_DIGEST:createHash('sha256').update(secrets.activation).digest('hex'),
      AI_API_KEY:secrets.ai_key||'',AI_BASE_URL:org.settings.ai.base_url,AI_MODEL:org.settings.ai.model,
    });
    await ready(state,originFor(org,'api')+'/api/health','api',120000,marker);
    state.stage='检查共享网页';
    await whileStarting(state,frontendAddress);
  }

  function start(org){
    if(['starting','running','stopping'].includes(phase(org)))return;
    const previous=runtimes.get(org.id);
    const state=runState(org.id,folder(org.id));
    runtimes.set(org.id,state);
    state.launch=(async()=>{
      await previous?.cleanup;
      await startAttempts(state,()=>launch(org,state));
      if(state.phase==='running')record('runtime_ready',org.id);
    })().catch(()=>{});
  }

  async function terminate(state){
    await Promise.all(state.children.map(async child=>{
      if(!child.pid||child.exitCode!==null||child.signalCode!==null)return;
      const exited=once(child,'exit').catch(()=>{});
      // IPC disconnect also stops children if the platform itself exits.
      if(child.connected)child.disconnect();
      await Promise.race([exited,pause(4000)]);
      if(child.exitCode===null&&child.signalCode===null){
        child.kill('SIGKILL');
        await Promise.race([exited,pause(4000)]);
      }
      if(child.exitCode===null&&child.signalCode===null)throw new Error('组织服务未能停止');
    }));
  }

  async function stop(org){
    const state=runtimes.get(org.id);
    if(!state)return;
    state.phase='stopping';
    state.abort.abort();
    await state.launch;
    await state.cleanup;
    await release(state);
    runtimes.delete(org.id);
  }

  async function release(state){
    state.releasing=true;
    try{
      const gateway=state.gateway;
      state.gateway=null;
      const closed=gateway?new Promise(resolve=>{
        gateway.close(resolve);
        gateway.closeAllConnections();
      }):undefined;
      await Promise.all([closed,terminate(state)]);
      state.children=[];
    }finally{state.releasing=false;}
  }
  async function stopFrontend(){
    const state=frontend;
    if(!state)return;
    state.phase='stopping';
    state.abort.abort();
    await state.address.catch(()=>{});
    await state.cleanup;
    await release(state);
    frontend=null;
  }

  async function inspect(org,action){
    if(!['api','web'].includes(action))return null;
    const file=await open(path.join(action==='web'?stateDir:folder(org.id),action+'.log'),'r').catch(()=>null);
    if(!file)return '';
    try{
      const {size}=await file.stat(),length=Math.min(size,8000),buffer=Buffer.alloc(length);
      await file.read(buffer,0,length,size-length);
      const secrets=readSecrets(org);
      return Object.values(secrets).filter(Boolean).reduce((output,secret)=>output.replaceAll(secret,'[已隐藏]'),buffer.toString('utf8'));
    }finally{await file.close();}
  }
  return {apply,start,stop,phase,status,inspect,folder,dataFolder,frontendAddress,stopFrontend,
    apiAddress:org=>originFor(org,'api'),webAddress:org=>originFor(org,'web')};
}
