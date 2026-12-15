import {createHash} from 'node:crypto';
import {mkdir,readdir,readFile,stat} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {releaseBuildCache} from './space-maintenance.mjs';
import {atomicWrite} from './deployment-runtime.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
// Deployment scripts are loaded at runtime.
const inputs=['package.json','package-lock.json','apps/api/src','apps/api/package.json','apps/api/tsconfig.json',
 'apps/web/src','apps/web/public','apps/web/package.json','apps/web/tsconfig.json','apps/web/next.config.ts','packages'];
const stamp=path.join(root,'.data','deployment-release.json');
const dependencyStamp=path.join(root,'.data','deployment-dependencies.json');
const runtime=[process.platform,process.arch,process.versions.modules].join('/');

async function readStamp(file){
 try{return JSON.parse(await readFile(file,'utf8'));}
 catch(error){return error.code==='ENOENT'?undefined:null;}
}

async function writeStamp(file,value){
 await mkdir(path.dirname(file),{recursive:true});
 await atomicWrite(file,JSON.stringify(value));
}

async function dependenciesHash(){
 return createHash('sha256').update(await readFile(path.join(root,'package-lock.json'))).digest('hex');
}

async function hasToolchain(){
 const required=['node_modules/next/dist/bin/next','node_modules/typescript/bin/tsc'];
 const files=await Promise.all(required.map(file=>stat(path.join(root,file)).catch(()=>null)));
 return files.every(file=>file?.isFile());
}
async function hashFiles(relative,hash){
 const file=path.join(root,relative),info=await stat(file);
 if(info.isDirectory()){
  for(const entry of (await readdir(file,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))){
   if(entry.isDirectory()||entry.isFile())await hashFiles(relative+'/'+entry.name,hash);
  }
 }else{
  hash.update(relative+'\0'+info.size+'\0');
  hash.update(await readFile(file));
 }
}
export async function deploymentRelease(){
 const hash=createHash('sha256');
 for(const input of inputs)await hashFiles(input,hash);
 const source=hash.digest('hex');
 const dependencies=await dependenciesHash();
 const built=await readStamp(stamp);
 const verified=await readStamp(dependencyStamp);
 const installed=verified===undefined?built:verified;
 const buildId=await readFile(path.join(root,'apps/web/.next/BUILD_ID'),'utf8').then(value=>value.trim()).catch(()=>null);
 const hasApi=await stat(path.join(root,'apps/api/dist/main.js')).then(row=>row.isFile()).catch(()=>false);
 const compatible=built?.runtime===runtime;
 const dependenciesFresh=installed?.runtime===runtime&&installed.dependencies===dependencies&&await hasToolchain();
 return {source,buildId,dependencies,runtime,dependenciesFresh,
  fresh:compatible&&hasApi&&!!buildId&&built?.source===source&&built?.buildId===buildId};
}
const command=process.argv[2];
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 if(command==='invalidate-dependencies'){
  // A failed reinstall must not fall back to the previous release's installation record.
  await writeStamp(dependencyStamp,null);
 }else if(command==='record-dependencies'){
  const dependencies=await dependenciesHash();
  if(process.argv[3]!==dependencies||!await hasToolchain())throw new Error('依赖清单已变更或安装不完整，请重新安装依赖。');
  await writeStamp(dependencyStamp,{dependencies,runtime});
 }else{
  const release=await deploymentRelease();
  if(command==='record'){
   if(!release.buildId||!(await stat(path.join(root,'apps/api/dist/main.js')).catch(()=>null))?.isFile())throw new Error('API 或网页构建产物缺失');
   if(process.argv[3]!==release.source)throw new Error('构建期间源码发生变化，请重新启动构建');
   await writeStamp(stamp,{source:release.source,buildId:release.buildId,dependencies:release.dependencies,runtime:release.runtime});
   await releaseBuildCache().catch(error=>console.warn('构建缓存清理已跳过',error.code||error.name));
  }else if(command==='launch-check'){
   const unfinished=await stat(path.join(root,'.data','rebuild-incomplete')).then(()=>true,error=>{if(error.code==='ENOENT')return false;throw error;});
   if(unfinished||!release.fresh||!release.dependenciesFresh)throw new Error('请先在当前服务器运行 scripts/rebuild-ubuntu.sh 构建应用。');
   console.log(release.source);
  }else console.log(JSON.stringify(release));
 }
}
