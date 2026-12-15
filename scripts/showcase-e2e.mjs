import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

async function freePort(){
  const server=net.createServer();
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const port=server.address().port;
  await new Promise(resolve=>server.close(resolve));
  return port;
}
const port=await freePort();
const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'org-os-showcase-'));
const adminPassword='ShowcaseAdmin2026!';
const accountPassword='OrgShow2026!';
const apiBase=`http://127.0.0.1:${port}/api`;
const env={...process.env,NODE_ENV:'test',PORT:String(port),API_HOST:'127.0.0.1',DATA_DIR:dataDir,
  BOOTSTRAP_ADMIN_PASSWORD:adminPassword,SHOWCASE_ADMIN_PASSWORD:adminPassword,SHOWCASE_PASSWORD:accountPassword,
  SHOWCASE_API_BASE:apiBase,AI_API_KEY:'',OPENAI_API_KEY:'',AI_BASE_URL:'',DATABASE_URL:'',S3_BUCKET:'',VIRUS_SCAN_COMMAND:''};
let output='';
const server=spawn(process.execPath,['apps/api/dist/main.js'],{cwd:process.cwd(),env,stdio:['ignore','pipe','pipe']});
server.stdout.on('data',chunk=>output=(output+chunk.toString()).slice(-4000));
server.stderr.on('data',chunk=>output=(output+chunk.toString()).slice(-4000));
async function ready(){
  for(let i=0;i<80;i++){
    if(server.exitCode!==null||server.signalCode!==null)throw new Error(`API 启动失败：${output}`);
    try{if((await fetch(`${apiBase}/health`)).ok)return;}catch{}
    await new Promise(resolve=>setTimeout(resolve,500));
  }
  throw new Error(`API 启动超时：${output}`);
}
async function run(file){
  const child=spawn(process.execPath,[file],{cwd:process.cwd(),env,stdio:'inherit'});
  const code=await new Promise(resolve=>child.once('exit',resolve));
  if(code!==0)throw new Error(`${file} 失败 (${code})`);
}
try{
  await ready();
  await run('scripts/setup-showcase.mjs');
  await run('scripts/showcase-smoke.mjs');
  await run('scripts/setup-showcase.mjs');
  await run('scripts/showcase-smoke.mjs');
  console.log('Main application showcase suite passed, including repeated setup.');
}finally{
  if(server.exitCode===null&&server.signalCode===null){
    const stopped=new Promise(resolve=>server.once('exit',resolve));
    server.kill('SIGTERM');await stopped;
  }
}
