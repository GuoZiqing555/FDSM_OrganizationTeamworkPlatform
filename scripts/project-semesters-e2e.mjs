import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
const dir=await fs.mkdtemp(path.join(os.tmpdir(),'project-semesters-'));
const port=5100+Math.floor(Math.random()*400),base=`http://127.0.0.1:${port}/api`;
const server=spawn(process.execPath,['apps/api/dist/main.js'],{env:{...process.env,PORT:String(port),DATA_DIR:dir,NODE_ENV:'test',BOOTSTRAP_ADMIN_PASSWORD:'admin12345',DATABASE_URL:'',AI_API_KEY:'',OPENAI_API_KEY:'',S3_BUCKET:'',VIRUS_SCAN_COMMAND:''},stdio:['ignore','pipe','pipe']});
let logs='';server.stdout.on('data',v=>logs+=v);server.stderr.on('data',v=>logs+=v);
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let assertions=0;
function eq(a,b){assert.deepEqual(a,b);assertions++;}
async function req(token,route,body,method=body===undefined?'GET':'POST',status){
 const response=await fetch(`${base}/${route}`,{method,headers:{Authorization:`Bearer ${token}`,...(body instanceof FormData?{}:{'Content-Type':'application/json'})},body:body===undefined?undefined:body instanceof FormData?body:JSON.stringify(body)});
 const text=await response.text();let data;try{data=JSON.parse(text);}catch{data=text;}
 if(status){eq(response.status,status);return data;}
 assert.ok(response.ok,`${route}: ${response.status} ${text}`);return data;
}
try{
 for(let i=0;i<160;i++){if(server.exitCode!==null)throw Error(logs);try{if((await fetch(`${base}/health`)).ok)break;}catch{}await delay(250);}
 const admin=(await req('','auth/login',{username:'admin',password:'admin12345'})).token;
 await req(admin,'people',{username:'guest',password:'testPassword123',display_name:'访客',role:'guest'});
 const guest=(await req('','auth/login',{username:'guest',password:'testPassword123'})).token;
 const current=await req(admin,'projects',{name:'本学期新项目'});
 eq(current.completion_override,null);eq(current.is_ended,false);eq(/\d{2}年(春季|秋季)学期/.test(current.semester_label),true);
 const past=await req(admin,'projects',{name:'新骨营',semester_year:2023,semester_season:'autumn',owner_org_unit:'培训部'});
 eq(past.is_ended,true);eq(past.ended_automatically,true);
 let p=await req(admin,`projects/${past.id}`,{expected_version:1,completion_override:false},'PATCH');eq(p.is_ended,false);
 p=await req(admin,`projects/${past.id}`,{expected_version:p.version,name:'新骨营旧期'},'PATCH');eq(p.completion_override,false);eq(p.is_ended,false);
 p=await req(admin,`projects/${past.id}`,{expected_version:p.version,completion_override:null},'PATCH');eq(p.is_ended,true);
 p=await req(admin,`projects/${past.id}`,{expected_version:p.version,completion_override:true,semester_year:2099},'PATCH');eq(p.is_ended,true);
 p=await req(admin,`projects/${past.id}`,{expected_version:p.version,completion_override:null},'PATCH');eq(p.is_ended,false);
 p=await req(admin,`projects/${past.id}`,{expected_version:p.version,semester_year:2023},'PATCH');eq(p.is_ended,true);
 await req(guest,`projects/${past.id}`,{expected_version:p.version,completion_override:false},'PATCH',403);
 await req(admin,`projects/${past.id}`,{expected_version:1,completion_override:false},'PATCH',409);
 await req(admin,'projects',{name:'错误学期',semester_year:26},'POST',400);
 await req(admin,'projects',{name:'错误学期',semester_season:'winter'},'POST',400);
 eq((await req(admin,`projects/${past.id}/summary`)).project.semester_label,'23年秋季学期');
 eq((await req(admin,`projects/${past.id}/timeline`)).project.is_ended,true);
 eq((await req(admin,'projects')).filter(p=>p.system_key).every(p=>!p.is_ended),true);
 console.log(`Project semesters E2E: ${assertions} assertions passed; isolated data: ${dir}`);
}catch(e){console.error(logs.slice(-4000));throw e;}finally{server.kill();}
