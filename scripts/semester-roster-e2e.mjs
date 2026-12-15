import {configureTestOrganization} from './test-organization.mjs';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
const dir=await fs.mkdtemp(path.join(os.tmpdir(),'semester-roster-'));
const port=5600+Math.floor(Math.random()*300),base=`http://127.0.0.1:${port}/api`;
const server=spawn(process.execPath,['apps/api/dist/main.js'],{env:{...process.env,PORT:String(port),DATA_DIR:dir,NODE_ENV:'test',BOOTSTRAP_ADMIN_PASSWORD:'admin12345',DATABASE_URL:'',AI_API_KEY:'',OPENAI_API_KEY:'',S3_BUCKET:'',VIRUS_SCAN_COMMAND:''},stdio:['ignore','pipe','pipe']});
let logs='';server.stdout.on('data',v=>logs+=v);server.stderr.on('data',v=>logs+=v);
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function request(token,route,body,status,method=body===undefined?'GET':'POST'){
 const response=await fetch(`${base}/${route}`,{method,headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
 const result=await response.json();if(status){assert.equal(response.status,status,JSON.stringify(result));return result;}assert.ok(response.ok,JSON.stringify(result));return result;
}
try{
 for(let i=0;i<160;i++){if(server.exitCode!==null)throw Error(logs);try{if((await fetch(`${base}/health`)).ok)break;}catch{}await delay(250);}
 const token=(await request('','auth/login',{username:'admin',password:'admin12345'})).token;
 const term={semester_year:2020,semester_season:'spring'},route='admin/semester-roster?semester_year=2020&semester_season=spring';
 const configure=(path,options)=>request(token,path,options?.body,undefined,options?.method);
 const blank=await request(token,'admin/semester-structure');
 assert.deepEqual(blank.departments,[]);
 assert.deepEqual(blank.positions.map(p=>p.name),['系统管理员','观察员']);
 await configureTestOrganization(configure,term);
 await configureTestOrganization(configure,{semester_year:2020,semester_season:'autumn'});
 await configureTestOrganization(configure);
 await request('',route,undefined,401);
 const roster=await request(token,route);assert.equal(roster.semester_year,2020);assert.equal(roster.semester_season,'spring');
 const body={...term,revision:roster.revision,entries:[{key:randomUUID(),department:'培训部',position:'部长',name:'历史任职同学'}]};
 const preview=await request(token,'admin/semester-roster/preview',body);assert.equal(preview.ready,true);assert.equal((await request(token,'directory?search=历史任职同学')).length,0);
 const applied=await request(token,'admin/semester-roster/apply',body);assert.equal(applied.created.length,1);
 const people=await request(token,'directory?search=历史任职同学');assert.equal(people.length,1);assert.equal(people[0].current_appointments.length,0);assert.equal(people[0].appointments[0].position,'部长');assert.equal(people[0].identity,'观察员');
 const newLogin=await request('','auth/login',{username:'历史任职同学',password:'12345'});
 await request(newLogin.token,route,undefined,403);await request(newLogin.token,'admin/semester-roster/apply',body,403);
 await request(token,'admin/semester-roster/apply',body,409);
 const saved=await request(token,route);assert.equal(saved.entries[0].name,'历史任职同学');assert.equal(saved.entries[0].person_id,people[0].person_id);
 const structurePath='admin/semester-structure';
 const save=(body,status=200)=>request(token,structurePath,body,status,'PATCH');
 const initial=await request(token,structurePath);
 const {semester_year,semester_season}=initial.current;
 const future=semester_season==='spring'?{semester_year,semester_season:'autumn'}:{semester_year:semester_year+1,semester_season:'spring'};
 const query='?'+new URLSearchParams(future);
 const futureRoster=()=>request(token,'admin/semester-roster'+query);
 const futureStructure=()=>request(token,structurePath+query);
 const rename=(structure,from,to)=>({...structure,departments:structure.departments.map(d=>d.name===from?{...d,name:to}:d)});
 const makeProject=term=>request(token,'projects',{...term,name:'项目'+term.semester_year,owner_org_unit:'培训部',related_departments:['培训部','实践部']});
 const nextProject=await makeProject(future);
 const laterProject=await makeProject({...future,semester_year:future.semester_year+1});
 async function checkProject(project,name){
  const {project:stored}=await request(token,`projects/${project.id}/summary`);
  assert.equal(stored.owner_org_unit,name);
  assert.deepEqual(stored.related_departments,[name,'实践部']);
 }
 const rosterBefore=await futureRoster();
 await request(token,'admin/semester-roster/apply',{...future,revision:rosterBefore.revision,entries:[{key:randomUUID(),department:'培训部',position:'部长',name:'未来任职同学'}]});
 const changed=await save({...rename(initial,'培训部','培训中心'),positions:initial.positions.map(p=>p.name==='部长'?{...p,name:'主任'}:p)});
 const inherited=await futureStructure();
 assert.equal(inherited.revision,changed.revision);
 await checkProject(nextProject,'培训中心');
 await checkProject(laterProject,'培训中心');
 const appointment=(await futureRoster()).entries.find(e=>e.name==='未来任职同学');
 assert.equal(appointment.department,'培训中心');
 assert.equal(appointment.position,'主任');
 assert.equal((await request(token,route)).entries[0].department,'培训部');
 await save({...inherited,departments:inherited.departments.map(d=>d.name==='培训中心'?{...d,deleted_at:true}:d)},409);
 await save(rename(inherited,'培训中心','未来培训中心'));
 await save(rename(changed,'培训中心','本期培训中心'));
 assert.ok((await futureStructure()).departments.some(d=>d.name==='未来培训中心'));
 assert.equal((await futureRoster()).entries.find(e=>e.name==='未来任职同学').department,'未来培训中心');
 await checkProject(nextProject,'未来培训中心');
 await checkProject(laterProject,'未来培训中心');
 const history=await request(token,structurePath+'?'+new URLSearchParams(term));
 await save(rename(history,'培训部','历史培训部'));
 assert.equal((await request(token,route)).entries[0].department,'历史培训部');
 const following=await request(token,structurePath+'?semester_year=2020&semester_season=autumn');
 assert.ok(following.departments.some(d=>d.name==='培训部'));
 assert.ok((await request(token,structurePath)).departments.some(d=>d.name==='本期培训中心'));
 console.log('Semester roster E2E passed including inherited appointments, project references, overrides and isolated history.');
}finally{
 server.kill();await new Promise(resolve=>server.exitCode!==null?resolve():server.once('exit',resolve));
 const target=path.resolve(dir);assert.equal(path.dirname(target),path.resolve(os.tmpdir()));assert.ok(path.basename(target).startsWith('semester-roster-'));
 await fs.rm(target,{recursive:true,force:true});
}
