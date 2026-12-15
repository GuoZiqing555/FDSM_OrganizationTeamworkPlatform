import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url));
const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8',maxBuffer:70*1024*1024}).trim();
const inputs=['org-os-update.json','package.json','package-lock.json','apps','packages','scripts','deploy'];
if(git('status','--porcelain','--',...inputs))throw new Error('请先提交应用源码和脚本，更新包使用已提交的 Git 版本。');
const commit=git('rev-parse','HEAD');
const target=path.resolve(process.argv[2]||path.join(root,'.backups','org-os-'+commit.slice(0,12)+'.zip'));
if(!target.endsWith('.zip'))throw new Error('输出文件须使用 .zip 扩展名');
await mkdir(path.dirname(target),{recursive:true});
const archive=execFileSync('git',['archive','--format=zip','--prefix=org-os/',commit,'--',...inputs],{cwd:root,maxBuffer:64*1024*1024});
await writeFile(target,archive,{flag:'wx'});
console.log(target);
console.log('Git',commit);
console.log('SHA-256',createHash('sha256').update(archive).digest('hex'));
