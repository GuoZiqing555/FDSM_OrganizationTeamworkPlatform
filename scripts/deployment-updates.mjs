import {randomUUID,createHash} from 'node:crypto';
import {mkdir,open,readFile,stat,unlink} from 'node:fs/promises';
import path from 'node:path';

export const archiveLimit=64*1024*1024;
const failure=(status,message)=>Object.assign(new Error(message),{status});
export const validId=id=>typeof id==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id);

export function githubSource({repository,ref="latest"},pinned=''){
  if(typeof repository!=='string'||!/^[\w-]{1,39}\/[\w.-]{1,100}$/.test(repository)||
    /^\.{1,2}$/.test(repository.split('/')[1])||pinned&&repository.toLowerCase()!==pinned.toLowerCase())
    throw failure(400,'请使用服务器允许的 GitHub 仓库，格式为 owner/repository');
  if(typeof ref!=='string'||!/^[\w][\w./-]{0,127}$/.test(ref)||ref.includes('..')||ref.includes('//')||ref.endsWith('/'))
    throw failure(400,'请填写 latest 或有效的发布标签');
  return {repository,ref};
}

export async function saveArchive(stream,file){
  const handle=await open(file,'wx',0o600);
  let size=0;
  const hash=createHash('sha256');
  try{
    for await(const chunk of stream){
      size+=chunk.length;
      if(size>archiveLimit)throw failure(413,'更新包超过 64 MiB');
      hash.update(chunk);
      await handle.writeFile(chunk);
    }
    if(!size)throw failure(400,'更新包为空');
    return hash.digest('hex');
  }catch(error){
    await handle.close();
    await unlink(file).catch(()=>{});
    throw error;
  }finally{await handle.close();}
}

export const assetName='org-os-'+process.platform+'-'+process.arch+'.zip';
// Only the GitHub API sees the token. Never follow an asset redirect with credentials.
export async function downloadGithub(input,file,{pinned='',token='',request=fetch}={}){
  const {repository,ref}=githubSource(input,pinned);
  const base='https://api.github.com/repos/'+repository;
  const headers={'User-Agent':'org-os-update',Accept:'application/vnd.github+json'};
  if(pinned&&token)headers.Authorization='Bearer '+token;
  const api=(route,binary=false)=>request(base+route,{headers:binary?{...headers,Accept:'application/octet-stream'}:headers,
    redirect:'manual',signal:AbortSignal.timeout(binary?180000:30000)});
  const response=await api(ref==='latest'?'/releases/latest':'/releases/tags/'+encodeURIComponent(ref));
  if(!response.ok)throw new Error('找不到 GitHub 发布版本，请检查仓库、标签与权限。HTTP '+response.status);
  const {tag_name:tag,assets,draft}=await response.json();
  const matches=Array.isArray(assets)&&assets.filter(asset=>asset.name===assetName&&asset.state==='uploaded');
  if(draft||typeof tag!=='string'||!tag||tag.length>128||!matches||matches.length!==1)
    throw new Error('请在该发布版本提供唯一的预编译附件 '+assetName);
  const {id,size,digest}=matches[0];
  if(!Number.isSafeInteger(id)||id<1||!Number.isSafeInteger(size)||size<1||size>archiveLimit)
    throw new Error('GitHub 附件编号或大小无效');
  let archive=await api('/releases/assets/'+id,true);
  if(archive.status===302){
    const url=new URL(archive.headers.get('location'));
    if(!['https://release-assets.githubusercontent.com','https://objects.githubusercontent.com'].includes(url.origin)||url.username||url.password)
      throw new Error('GitHub 下载地址不符合要求');
    archive=await request(url,{redirect:'error',signal:AbortSignal.timeout(180000)});
  }
  if(archive.status!==200||!archive.body)throw new Error('下载 GitHub 附件失败。HTTP '+archive.status);
  const checksum=await saveArchive(archive.body,file);
  if((await stat(file)).size!==size||digest&&digest!=='sha256:'+checksum)
    throw new Error('GitHub 附件大小或校验码不匹配');
  return {tag,checksum};
}

export function platformUpdates({stateDir,verifyPassword,record,jsonBody}){
  const dir=path.join(stateDir,'updates');
  const pinned=process.env.ORG_OS_GITHUB_REPOSITORY||'';
  const enabled=process.env.ORG_OS_SUPERVISED==='1'&&process.connected;
  let receiving=false;
  async function status(){
    if(!enabled)return {enabled:false};
    const current=JSON.parse(await readFile(path.join(dir,'status.json'),'utf8'));
    return {...current,enabled:true,pinned,assetName,busy:receiving||current.busy};
  }
  return async function update(req,url){
    const action=url.pathname.slice('/api/server/updates'.length);
    if(!action&&req.method==='GET')return status();
    if(req.method!=='POST'||!['/github','/zip','/rollback'].includes(action))throw failure(404,'更新接口不存在');
    if(!enabled)throw failure(409,'请用 Ubuntu 启动脚本运行总后台');
    let password;
    try{password=decodeURIComponent(req.headers['x-update-password']||'');}catch{throw failure(400,'密码格式无效');}
    verifyPassword(password);
    const current=await status();
    if(receiving||current.busy)throw failure(409,'已有更新任务正在进行');
    if(action==='/rollback'&&!current.previous)throw failure(409,'没有可回退的版本');
    receiving=true;
    const job={kind:'update',id:randomUUID(),source:action.slice(1)};
    const file=path.join(dir,job.id+'.zip');
    try{
      if(action==='/zip'){
        if(req.headers['content-type']!=='application/zip')throw failure(415,'请上传 ZIP 更新包');
        if(Number(req.headers['content-length'])>archiveLimit)throw failure(413,'更新包超过 64 MiB');
        await mkdir(dir,{recursive:true,mode:0o700});
        job.checksum=await saveArchive(req,file);
        if(req.headers['x-archive-sha256']&&req.headers['x-archive-sha256']!==job.checksum)
          throw failure(400,'更新包校验码不匹配');
      }else if(action==='/github'){
        Object.assign(job,githubSource(await jsonBody(req,2048),pinned));
      }
      record('update_requested',null,job);
      return await new Promise((resolve,reject)=>{
        function done(message){
          if(message?.kind!=='accepted'||message.id!==job.id)return;
          clearTimeout(timer);
          process.off('message',done);
          if(message.error)reject(failure(409,message.error));
          else resolve({id:job.id});
        }
        const timer=setTimeout(()=>done({kind:'accepted',id:job.id,error:'启动器未响应，请刷新查看更新状态'}),15000);
        process.on('message',done);
        process.send(job,error=>{if(error)done({kind:'accepted',id:job.id,error:'启动器连接已断开'});});
      });
    }catch(error){
      if(action==='/zip')await unlink(file).catch(()=>{});
      throw error;
    }finally{receiving=false;}
  };
}
