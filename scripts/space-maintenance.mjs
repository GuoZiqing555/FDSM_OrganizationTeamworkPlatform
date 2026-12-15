import {lstat,readdir,readFile,realpath,unlink,rmdir} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url));
const day=86400000;
const info=target=>lstat(target).catch(error=>{if(error.code!=='ENOENT')throw error;});
const marker='.org-os-test.json';
const testName=/^deployment-test-[a-zA-Z0-9]{6}$/;

// Inspect the entire disposable unit before removing individual files. A link,
// mount, busy directory or unknown file type leaves that unit untouched.
export async function inventory(base,relative){
 const parent=await realpath(base);
 const parts=relative.split('/');
 let folder=parent;
 for(const part of parts){
  if(!part||part==='.'||part==='..'||path.basename(part)!==part)return;
  folder=path.join(folder,part);
  if(!(await info(folder))?.isDirectory()||await realpath(folder)!==folder)return;
 }
 const files=[],dirs=[];
 const device=(await lstat(parent)).dev;
 async function visit(dir){
  for(const item of await readdir(dir,{withFileTypes:true})){
   const file=path.join(dir,item.name);
   if(item.isSymbolicLink())return false;
   if(item.isDirectory()){
    const stat=await lstat(file);
    if(!stat.isDirectory()||stat.dev!==device||await realpath(file)!==file||!await visit(file))return false;
   }else if(item.isFile()){
    const stat=await lstat(file);
    if(!stat.isFile()||stat.dev!==device)return false;
    files.push({file,size:stat.size,mtime:stat.mtimeMs});
   }else return false;
  }
  dirs.push(dir);
  return true;
 }
 if(await visit(folder))return {files,dirs};
}

export async function discard(unit){
 if(!unit)return 0;
 let bytes=0;
 for(const {file,size,mtime} of unit.files){
  const stat=await info(file);
  if(!stat?.isFile()||stat.size!==size||stat.mtimeMs!==mtime||await realpath(file)!==file)continue;
  await unlink(file);
  bytes+=size;
 }
 for(const dir of unit.dirs)await rmdir(dir).catch(error=>{
  if(!['ENOENT','ENOTEMPTY','EEXIST'].includes(error.code))throw error;
 });
 return bytes;
}

// Only called by the release recorder, after Next has exited successfully.
// Runtime image caches, .next/server, public, dev builds and dependencies stay intact.
export async function releaseBuildCache(){
 return discard(await inventory(root,'apps/web/.next/cache/webpack'));
}

async function staleTest(data,entry,now){
 if(!entry.isDirectory()||!testName.test(entry.name))return 0;
 const file=path.join(data,entry.name,marker);
 const stat=await info(file);
 if(!stat?.isFile()||stat.size>512||stat.mtimeMs>now-7*day)return 0;
 const run=JSON.parse(await readFile(file,'utf8'));
 if(run.kind!=='deployment-e2e'||run.name!==entry.name||!Number.isSafeInteger(run.pid)||run.pid<1)return 0;
 try{process.kill(run.pid,0);return 0;}catch(error){if(error.code!=='ESRCH')return 0;}
 const unit=await inventory(data,entry.name);
 if(!unit||unit.files.some(item=>item.mtime>now-7*day))return 0;
 unit.files.sort((a,b)=>Number(a.file===file)-Number(b.file===file));
 return discard(unit);
}
export async function cleanTemporaryFiles(data,state,now=Date.now()){
 let bytes=0;
 async function prune(folder,pattern){
  if(!(await info(folder))?.isDirectory())return;
  for(const entry of await readdir(folder,{withFileTypes:true})){
   if(!entry.isFile()||!pattern.test(entry.name))continue;
   const file=path.join(folder,entry.name),stat=await info(file);
   if(stat?.isFile()&&stat.mtimeMs<now-day)bytes+=await discard({files:[{file,size:stat.size,mtime:stat.mtimeMs}],dirs:[]});
  }
 }
 if((await info(data))?.isDirectory()){
  data=await realpath(data);
  await prune(data,/^deployment-(?:release|dependencies)\.json\.[a-f0-9]{16}\.tmp$/);
  const active=await realpath(state);
  for(const entry of await readdir(data,{withFileTypes:true})){
   const rel=path.relative(path.join(data,entry.name),active);
   if(rel&&!rel.startsWith('..'))continue;
   if(!rel)continue;
   bytes+=await staleTest(data,entry,now).catch(()=>0);
  }
 }
 const organizations=path.join(state,'organizations');
 if((await info(organizations))?.isDirectory()){
  for(const entry of await readdir(organizations,{withFileTypes:true})){
   if(!entry.isDirectory()||! /^[a-f0-9-]{36}$/i.test(entry.name))continue;
   await prune(path.join(organizations,entry.name),/^(?:settings\.json(?:\.png|\.login-image)?|notification-channels\.json)\.[a-f0-9]{16}\.tmp$/);
  }
 }
 return bytes;
}

export function scheduleMaintenance(state){
 let busy=false;
 async function run(){
  if(busy)return;
  busy=true;
  try{
   const bytes=await cleanTemporaryFiles(path.join(root,'.data'),state);
   if(bytes)console.log('已清理临时文件',bytes,'字节');
  }catch(error){console.warn('临时文件清理已跳过',error.code||error.name);}
  finally{busy=false;}
 }
 setTimeout(run,30000).unref();
 setInterval(run,day).unref();
}
