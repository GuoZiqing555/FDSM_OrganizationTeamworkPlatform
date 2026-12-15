// Portable organization snapshots. Never accept an unsigned database image.
import path from 'node:path';
import {copyFile,link,lstat,mkdir,open,readdir,rm,statfs} from 'node:fs/promises';
import {createHash,createHmac,randomUUID,timingSafeEqual} from 'node:crypto';
import {publishRename} from './deployment-runtime.mjs';

const chunkSize=4*1024*1024, batchSize=32*1024*1024, manifestLimit=64*1024*1024;
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const fail=(status,message)=>{throw Object.assign(new Error(message),{status});};
const uuid=value=>typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const sign=(key,manifest)=>createHmac('sha256',key).update('org-os/local-snapshot/v2\0').update(JSON.stringify(manifest)).digest('hex');
const relative=name=>{
  if(typeof name!=='string'||!/^(postgres|objects)(\/|$)/.test(name)||
    name.split('/').some(part=>!part||part==='.'||part==='..'||/[\\:\x00]/.test(part)))fail(400,'快照文件路径无效');
  return name;
};

// Pack small database files together. Attachments start on block boundaries so
// insertion, deletion or renaming elsewhere cannot shift their block hashes.
export function snapshotPlan(files){
  const blocks=[];
  let block,previous;
  for(const {path:name,size} of files){
    relative(name);
    if(!Number.isSafeInteger(size)||size<0)fail(400,'快照文件大小无效');
    // Bound shifts after a database change to a small range of relation IDs.
    const relation=/^(postgres\/(?:base\/\d+|global))\/(\d+)/.exec(name);
    const group=relation&&size<512*1024?relation[1]+'/'+Math.floor(Number(relation[2])/64):name;
    if(group!==previous)block=null;
    previous=group;
    for(let offset=0;offset<size;){
      if(!block||block.size===chunkSize){
        block={size:0,parts:[]};
        blocks.push(block);
      }
      const length=Math.min(size-offset,chunkSize-block.size);
      block.parts.push({name,offset,length});
      block.size+=length;
      offset+=length;
    }
  }
  return blocks;
}

async function transferBlock(root,block,input){
  const buffer=input??Buffer.alloc(block.size);
  let cursor=0;
  for(const {name,offset,length} of block.parts){
    // Retrying the first part must also replace a partial write (e.g. ENOSPC).
    const handle=await open(path.join(root,name),input?(offset?'r+':'w'):'r',0o600);
    try{
      for(let done=0;done<length;){
        const args=[buffer,cursor+done,length-done,offset+done];
        const n=input?(await handle.write(...args)).bytesWritten:(await handle.read(...args)).bytesRead;
        if(!n)fail(409,'快照内容不完整，请重新准备');
        done+=n;
      }
    }finally{await handle.close();}
    cursor+=length;
  }
  return buffer;
}

async function inventory(root){
  const directories=[],files=[];
  let size=0;
  async function walk(name){
    const file=path.join(root,relative(name));
    const info=await lstat(file);
    if(info.isDirectory()){
      directories.push(name);
      for(const child of (await readdir(file)).sort())await walk(name+'/'+child);
    }else if(info.isFile()){
      files.push({path:name,size:info.size});size+=info.size;
    }else fail(409,'数据目录包含链接或特殊文件，无法安全备份');
  }
  await walk('postgres');
  if(!files.some(item=>item.path==='postgres/PG_VERSION'))fail(409,'未找到组织数据库');
  if(await lstat(path.join(root,'objects')).catch(e=>{if(e.code!=='ENOENT')throw e;}))await walk('objects');
  return {directories,files,size};
}

async function freeze(root,destination,listing){
  const dbBytes=listing.files.reduce((sum,file)=>sum+(file.path.startsWith('postgres/')?file.size:0),0);
  await requireSpace(destination,dbBytes,'磁盘空间不足以暂存数据库，请停用组织后直接下载');
  for(const name of listing.directories)await mkdir(path.join(destination,name),{mode:0o700});
  for(const file of listing.files){
    const src=path.join(root,file.path),target=path.join(destination,file.path);
    // Local storage publishes a new key by rename, never editing the file in place.
    if(file.path.startsWith('objects/')){
      try{await link(src,target);}
      catch(e){
        if(['EXDEV','ENOSYS','ENOTSUP','EOPNOTSUPP','EPERM','EMLINK'].includes(e.code))
          fail(409,'当前磁盘不支持附件硬链接，请停用该组织后下载');
        throw e;
      }
    }else await copyFile(src,target);
  }
}

async function requireSpace(root,size,message){
  const disk=await statfs(root);
  if(disk.bavail*disk.bsize<size+64*1024*1024)fail(409,message);
}

async function prepareImport(root,manifest){
  await requireSpace(root,manifest.size,'磁盘可用空间不足，恢复需要一份完整组织数据的空间和至少 64 MB 余量');
  for(const name of manifest.directories)await mkdir(path.join(root,relative(name)),{mode:0o700});
  for(const file of manifest.files)if(file.size===0)await (await open(path.join(root,file.path),'wx',0o600)).close();
}

function verify(key,org,envelope){
  const {manifest,signature}=envelope??{};
  if(!manifest||manifest.version!==2||manifest.format!=='org-os/snapshot'||manifest.chunkSize!==chunkSize||
    manifest.organization!==org.id||!uuid(manifest.id)||typeof signature!=='string'||!/^[a-f0-9]{64}$/.test(signature)||
    !timingSafeEqual(Buffer.from(signature,'hex'),Buffer.from(sign(key,manifest),'hex')))
    fail(400,'快照清单不完整、已修改，或不属于当前平台与组织');
  return manifest;
}

async function binary(req){
  const chunks=[];
  let length=0;
  for await(const data of req){
    length+=data.length;
    if(length>chunkSize)fail(413,'数据块超过上限');
    chunks.push(data);
  }
  return Buffer.concat(chunks);
}

export async function organizationTransfers({key,organization,organizations,runtime,serial,verifyPassword,record,jsonBody,activate}){
  const jobs=new Map();
  const staging=id=>path.join(runtime.folder(id),'snapshot-transfer');
  const clean=async id=>{
    jobs.delete(id);
    await rm(staging(id),{force:true,recursive:true,maxRetries:3});
  };
  // Only our temporary slot is disposable. Restored data is published outside it.
  for(const org of organizations())await clean(org.id);
  const expiry=60*60*1000;
  setInterval(()=>{
    for(const [id,job] of jobs)if(Date.now()-job.used>expiry)
      void serial(id,async()=>{
        if(jobs.get(id)===job&&Date.now()-job.used>expiry)await clean(id);
      }).catch(()=>console.error('清理组织快照临时目录失败'));
  },60000).unref();

  function assertIdle(id){
    if(jobs.has(id))fail(409,'该组织正在传输备份，请先完成或取消');
  }

  async function begin(org,action,body,owner){
    verifyPassword(body.password);
    const id=org.id,upload=action==='import';
    const old=jobs.get(id);
    const restored=upload?verify(key,org,body.snapshot):null;
    if(old&&upload&&old.upload&&old.manifest.id===restored.id&&old.owner===owner){
      old.used=Date.now();
      return progress(old);
    }
    assertIdle(id);
    const running=!!org.enabled;
    if(upload&&(running||runtime.phase(org)!=='stopped'))fail(409,'恢复前请先停用该组织');
    if(!upload&&runtime.phase(org)!==(running?'running':'stopped'))fail(409,'请等待组织启动完成或先停用');
    const work=staging(id);
    await clean(id);
    await mkdir(work,{recursive:true,mode:0o700});
    try{
      let manifest=restored,root=work;
      if(upload){
        await prepareImport(root,manifest);
      }else{
        const source=runtime.dataFolder(org);
        const pause=running;
        if(pause)await runtime.stop(org);
        try{
          if(!(await lstat(source)).isDirectory())fail(409,'组织数据根目录无效');
          const listing=await inventory(source);
          manifest={format:'org-os/snapshot',version:2,organization:id,name:org.settings.name,
            id:randomUUID(),createdAt:new Date().toISOString(),
            chunkSize,...listing,blocks:[]};
          if(pause)await freeze(source,work,listing);
          else root=source;
        }finally{
          if(pause)runtime.start(organization(id));
        }
      }
      const plan=snapshotPlan(manifest.files);
      const job={id:randomUUID(),owner,used:Date.now(),upload,manifest,root,plan,index:0,done:0,
        seen:new Map(),slot:org.data_slot,checked:0,verified:0};
      jobs.set(id,job);
      record(upload?'snapshot_import_started':'snapshot_export_started',id,{snapshot:manifest.id});
      return progress(job);
    }catch(error){await clean(id);throw error;}
  }

  function progress(job){
    const {manifest,index,done,plan,upload}=job;
    const state={job:job.id,index,done,total:manifest.size};
    if(index===plan.length){
      if(!upload){
        const snapshot={manifest,signature:sign(key,manifest)};
        if(Buffer.byteLength(JSON.stringify(snapshot))>manifestLimit-4096)fail(413,'快照清单超过 64 MB，无法导出');
        state.snapshot=snapshot;
      }else if(job.verified===plan.length)state.ready=true;
      else state.checked=job.checked;
    }
    return state;
  }

  async function step(job,bytes,offset){
    const {manifest,plan,root,upload}=job;
    if(bytes&&(!upload||!Number.isSafeInteger(offset)||offset<0||offset>job.index))fail(409,'分块顺序错误');
    if(bytes&&offset<job.index)return progress(job); // response lost after a successful write
    if(upload&&job.index===plan.length){
      const start=job.checked;
      while(job.verified<plan.length&&job.checked-start<batchSize){
        const data=await transferBlock(root,plan[job.verified]);
        if(digest(data)!==manifest.blocks[job.verified].hash)fail(409,'合并后的文件校验失败，原数据未切换');
        job.verified++;job.checked+=data.length;
      }
      return progress(job);
    }
    const start=job.done;
    while(job.index<plan.length&&job.done-start<batchSize){
      const index=job.index,block=plan[index];
      if(upload){
        const hash=manifest.blocks[index].hash;
        const prior=job.seen.get(hash);
        if(prior!==undefined)bytes=await transferBlock(root,plan[prior]);
        if(!bytes)break;
        if(bytes.length!==block.size||digest(bytes)!==hash)fail(400,'数据块校验失败，请检查备份目录');
        await transferBlock(root,block,bytes);
        job.seen.set(hash,index);
        bytes=null;
      }else{
        const data=await transferBlock(root,block);
        manifest.blocks.push({hash:digest(data),size:block.size});
      }
      job.index++;job.done+=block.size;
    }
    const result=progress(job);
    if(upload&&job.index<plan.length&&!job.seen.has(manifest.blocks[job.index].hash))result.need=true;
    return result;
  }

  async function finish(org,job){
    if(job.index!==job.plan.length||(job.upload&&job.verified!==job.plan.length))fail(409,'传输或校验尚未完成');
    const id=org.id,snapshot=job.manifest.id;
    if(!job.upload){
      await clean(id);
      record('snapshot_exported',id,{snapshot,bytes:job.done});
      return {ok:true};
    }
    if(org.enabled||runtime.phase(org)!=='stopped'||org.data_slot!==job.slot)fail(409,'组织状态已改变，无法恢复');
    const tree=await inventory(job.root);
    if(JSON.stringify(tree.files)!==JSON.stringify(job.manifest.files)||
      JSON.stringify(tree.directories)!==JSON.stringify(job.manifest.directories))
      fail(409,'恢复目录与快照清单不一致，原数据未切换');
    const dataSlot='data-'+randomUUID();
    const target=path.join(runtime.folder(id),dataSlot);
    await publishRename(job.root,target);
    jobs.delete(id);
    try{return await activate(org,dataSlot,snapshot);}
    catch(error){
      // The registry transaction rolled back. Keep the verified staging tree retryable.
      await publishRename(target,job.root);
      jobs.set(id,job);
      throw error;
    }
  }

  async function route(req,res,url,token){
    const match=/^\/api\/organizations\/([a-f0-9-]{36})\/transfers\/(export|import|step|read|write|finish|cancel|status|reset|keepalive)$/.exec(url.pathname);
    if(!match)return false;
    if(req.method!=='POST')fail(405,'仅支持 POST');
    const [,id,action]=match;
    const initial=action==='export'||action==='import';
    const owner=digest(token);
    const jobId=req.headers['x-snapshot-job'];
    const index=Number(url.searchParams.get('index')??-1);
    const data=initial||action==='reset'?await jsonBody(req,action==='import'?manifestLimit:4096):action==='write'?await binary(req):null;
    let result;
    try{
      result=await serial(id,async()=>{
        const org=organization(id);
        if(initial)return begin(org,action,data,owner);
        const job=jobs.get(id);
        if(action==='status')return job?{active:true,upload:job.upload,job:job.id,resumable:job.upload&&owner===job.owner}:{active:false};
        if(action==='reset')verifyPassword(data.password);
        if(!job||(action!=='reset'&&job.owner!==owner)||job.id!==jobId)fail(410,'传输已过期，请重新选择目录');
        job.used=Date.now();
        if(action==='keepalive')return {ok:true};
        if(action==='cancel'||action==='reset'){
          await clean(id);
          record('snapshot_cancelled',id,{snapshot:job.manifest.id});
          return {ok:true};
        }
        if(action==='finish')return finish(org,job);
        if(action==='read'){
          const block=job.plan[index];
          if(job.upload||!block||job.index!==job.plan.length)fail(400,'无效的下载分块');
          const bytes=await transferBlock(job.root,block);
          if(digest(bytes)!==job.manifest.blocks[index].hash)fail(409,'快照数据已改变，请重新下载');
          return bytes;
        }
        return step(job,data,index);
      });
    }catch(error){
      if(error.code==='ENOSPC')fail(507,'磁盘空间不足，原数据未切换');
      if(error.code==='ENOENT')fail(409,'未找到完整数据，请确认已初始化组织或所选快照仍存在');
      throw error;
    }
    const raw=Buffer.isBuffer(result);
    res.writeHead(200,{'content-type':raw?'application/octet-stream':'application/json; charset=utf-8'});
    res.end(raw?result:JSON.stringify(result));
    return true;
  }
  return {route,assertIdle};
}
