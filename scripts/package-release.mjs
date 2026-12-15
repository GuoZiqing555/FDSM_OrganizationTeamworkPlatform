// Build in a clean checkout on the target OS, architecture and Node ABI.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdir,readFile,readdir,writeFile,lstat} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import JSZip from 'jszip';
import {assetName,archiveLimit} from './deployment-updates.mjs';
import {deploymentRelease} from './deployment-build.mjs';

const root=path.resolve(fileURLToPath(new URL('../',import.meta.url)));
const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8',maxBuffer:16*1024**2}).trim();
const inputs=['package.json','package-lock.json','apps','packages','scripts','deploy'];
if(path.resolve(git('rev-parse','--show-toplevel'))!==root||git('status','--porcelain','--',...inputs))
 throw Error('请使用已提交且干净的项目目录打包。');
const {fresh,dependenciesFresh,runtime,buildId,source,dependencies}=await deploymentRelease();
if(!fresh||!dependenciesFresh)throw Error('请先使用项目构建脚本完成编译。');
const commit=git('rev-parse','HEAD');
const sha=data=>createHash('sha256').update(data).digest('hex');
const zip=new JSZip(),compiled={};
async function add(name,build=false){
 const local=path.join(root,name);
 const entry=await lstat(local);
 if(!entry.isFile()||entry.size>32*1024**2||/(^|\/)(?:\.env(?!\.example$)|\.data|node_modules|registry\.(?:key|sqlite))/.test(name))
  throw Error('不支持的更新文件 '+name);
 const data=await readFile(local);
 zip.file('org-os/'+name,data,{createFolders:false});
 if(build)compiled[name]=sha(data);
}
for(const name of git('ls-files','-z','--',...inputs).split('\0').filter(Boolean))await add(name);
async function outputs(dir){
 for(const item of await readdir(path.join(root,dir),{withFileTypes:true})){
  if(dir==='apps/web/.next'&&['cache','trace','diagnostics','types'].includes(item.name))continue;
  const name=dir+'/'+item.name;
  if(item.isDirectory())await outputs(name);
  else await add(name,true);
 }
}
await outputs('apps/api/dist');
await outputs('apps/web/.next');
zip.file('org-os/org-os-update.json',JSON.stringify({format:'org-os-release-v1',launcher:1,
 runtime,buildId,source,dependencies,commit,compiled}),{createFolders:false});
const bytes=await zip.generateAsync({type:'nodebuffer',compression:'DEFLATE',compressionOptions:{level:6}});
if(bytes.length>archiveLimit)throw Error('发布包超过 64 MiB');
const target=path.resolve(process.argv[2]||path.join(root,'.backups',commit.slice(0,12)),assetName);
await mkdir(path.dirname(target),{recursive:true});
await writeFile(target,bytes,{flag:'wx'});
await writeFile(target+'.sha256',sha(bytes)+'  '+assetName+'\n',{flag:'wx'});
console.log(target,sha(bytes));
