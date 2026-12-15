import {configureTestOrganization} from './test-organization.mjs';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const port = 3101 + Math.floor(Math.random() * 300);
const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'org-os-e2e-'));
const env = { ...process.env, PORT:String(port), DATA_DIR:dataDir,
  NODE_ENV:'test', BOOTSTRAP_ADMIN_PASSWORD:'admin12345',
  AI_API_KEY:'', OPENAI_API_KEY:'', AI_BASE_URL:'', DATABASE_URL:'', S3_BUCKET:'', VIRUS_SCAN_COMMAND:'',
  API_BASE_URL:`http://localhost:${port}/api` };
const server = spawn(process.execPath, ['apps/api/dist/main.js'], { cwd:process.cwd(), env, stdio:['ignore','pipe','pipe'] });
let serverOutput = '';
server.stdout.on('data', chunk => serverOutput += chunk.toString());
server.stderr.on('data', chunk => serverOutput += chunk.toString());
async function ready() {
  for (let i=0;i<60;i++) {
    if (server.exitCode !== null) throw new Error(`API exited early:\n${serverOutput}`);
    try { const res=await fetch(`${env.API_BASE_URL}/health`); if (res.ok) return; } catch {}
    await new Promise(resolve => setTimeout(resolve,1000));
  }
  throw new Error(`API did not start:\n${serverOutput}`);
}
async function run(file) {
  const child=spawn(process.execPath,[`scripts/${file}`],{cwd:process.cwd(),env,stdio:'inherit'});
  const code=await new Promise(resolve=>child.on('exit',resolve));
  if(code!==0) throw new Error(`${file} failed with exit code ${code}`);
}
try {
  await ready();
  await run('smoke.mjs');
  await run('date-smoke.mjs');
  await run('asset-smoke.mjs');
  await run('person-smoke.mjs');
  await run('template-smoke.mjs');
  const {token}=await (await fetch(env.API_BASE_URL+'/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'admin',password:env.BOOTSTRAP_ADMIN_PASSWORD})})).json();
  await configureTestOrganization(async(route,options={})=>{
    const result=await fetch(env.API_BASE_URL+'/'+route,{method:options.method,headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(options.body)});
    if(!result.ok)throw Error(route+' '+result.status);
    return result.json();
  });
  await run('permission-smoke.mjs');
  await run('notification-smoke.mjs');
  console.log('End-to-end suite passed.');
} finally {
  server.kill();
  // The isolated directory is left in the system temp folder for inspection if a case fails.
}
