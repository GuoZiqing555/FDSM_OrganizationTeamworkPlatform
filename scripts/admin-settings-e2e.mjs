import {configureTestOrganization} from './test-organization.mjs';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
let mode='usage',calls=0;const seen=[];
const provider=createServer(async(req,res)=>{
 let body='';for await(const part of req)body+=part;
 seen.push({url:req.url,authorization:req.headers.authorization,body:body?JSON.parse(body):null});
 res.setHeader('Content-Type','application/json');
 if(req.url==='/v1/models'){res.end(JSON.stringify({object:'list',data:[{id:'model-b',object:'model'},{id:'model-a',object:'model'}]}));return;}
 if(mode==='fail'){res.writeHead(401);res.end(JSON.stringify({error:{message:'private-provider-error'}}));return;}
 calls++;
 const answer={mode:'refuse',selection_scope:'single',reason:'unrelated',question:'',answer:'',choices:[],targets:[],operations:[]};
 res.end(JSON.stringify({id:'response-'+calls,model:JSON.parse(body).model,object:'response',status:'completed',...(mode==='usage'?{usage:{input_tokens:100,output_tokens:25,total_tokens:125,input_tokens_details:{cached_tokens:30}}}:{}),output:[{type:'message',role:'assistant',content:[{type:'output_text',text:JSON.stringify(answer),annotations:[]}]}]}));
});
await new Promise(resolve=>provider.listen(0,'127.0.0.1',resolve));
const port=6000+Math.floor(Math.random()*200),base=`http://127.0.0.1:${port}/api`,baseURL=`http://127.0.0.1:${provider.address().port}/v1`,dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'org-settings-'));
let child,output='',token='';
function start(){child=spawn(process.execPath,['apps/api/dist/main.js'],{cwd:process.cwd(),env:{...process.env,NODE_ENV:'test',PORT:String(port),API_HOST:'127.0.0.1',DATA_DIR:dataDir,BOOTSTRAP_ADMIN_PASSWORD:'admin12345',AI_API_KEY:'env-test-key',AI_BASE_URL:baseURL,AI_MODEL:'env-model',DATABASE_URL:'',S3_BUCKET:'',VIRUS_SCAN_COMMAND:''},stdio:['ignore','pipe','pipe']});child.stdout.on('data',b=>output=(output+b).slice(-5000));child.stderr.on('data',b=>output=(output+b).slice(-5000));}
async function stop(){if(child&&child.exitCode===null&&child.signalCode===null){const done=new Promise(r=>child.once('exit',r));child.kill();await done;}}
async function ready(){for(let i=0;i<150;i++){if(child.exitCode!==null)throw Error(output);try{if((await fetch(`${base}/health`)).ok)return;}catch{}await new Promise(r=>setTimeout(r,300));}throw Error(output);}
async function call(route,method='GET',body,expected=200,as=token){const res=await fetch(`${base}/${route}`,{method,headers:{Authorization:`Bearer ${as}`,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});const value=await res.json();assert.equal(res.status,expected,`${route}: ${JSON.stringify(value)}`);return value;}
const post=(route,body={},expected=201,as=token)=>call(route,'POST',body,expected,as);
const patch=(route,body,expected=200)=>call(route,'PATCH',body,expected);
async function run(as=token){const r=await post('ai/runs',{text:'今天天气怎么样'},201,as);for(let i=0;i<150;i++){const v=await call(`ai/runs/${r.id}`,'GET',undefined,200,as);if(!['queued','running'].includes(v.status))return v;await new Promise(r=>setTimeout(r,100));}throw Error('run timeout');}
try{
 start();await ready();const admin=await post('auth/login',{username:'admin',password:'admin12345'});token=admin.token;
 await call('admin/ai/settings','GET',undefined,403);
 await patch('admin/ai/settings',{base_url:baseURL,api_key:'new-secret-test-key',model:'model-a',expected_version:0},403);
 await post('admin/ai/models',{base_url:baseURL,api_key:'draft-key'},403);
 assert.equal((await run()).status,'completed');assert.equal(seen.at(-1).body.model,'env-model');assert.equal(seen.at(-1).authorization,'Bearer env-test-key');
 await configureTestOrganization((route,options)=>call(route,options?.method,options?.body));
 const member=await post('people',{username:'member',display_name:'成员甲',identity:'干事',org_unit:'培训部'});const staff=(await post('auth/login',{username:'member',password:'12345'})).token;
 await call('admin/ai/settings','GET',undefined,403,staff);await call('admin/ai/usage','GET',undefined,403,staff);await post('admin/ai/models',{},403,staff);await post('admin/departments',{name:'非法部门'},403,staff);
 assert.equal((await run(staff)).status,'completed');mode='unreported';await run(staff);mode='fail';const failed=await run(staff);assert.equal(failed.status,'failed');assert.equal(JSON.stringify(failed).includes('private-provider-error'),false);mode='usage';
 const usage=await call('admin/ai/usage'),a=usage.find(u=>u.id===admin.actor.id),b=usage.find(u=>u.id===member.id);assert.equal(a.total_tokens,'125');assert.equal(b.input_tokens,'100');assert.equal(b.output_tokens,'25');assert.equal(b.total_tokens,'125');assert.equal(b.cached_tokens,'30');assert.equal(b.calls,3);assert.equal(b.unreported_calls,1);assert.equal(b.failed_calls,1);
 assert.equal((await call('admin/ai/usage?from=2000-01-01&to=2000-01-02')).find(u=>u.id===member.id).calls,0);await call('admin/ai/usage?from=2026-02-30','GET',undefined,400);
 const training=(await call('departments')).find(d=>d.name==='培训部');const p=await post('projects',{name:'新骨营',owner_org_unit:'培训部',related_departments:['培训部']});assert.equal(p.owner_org_unit,'培训部');
 const renamed=await patch(`admin/departments/${training.id}`,{name:'学习发展部',expected_version:training.version});const updated=await call(`projects/${p.id}`);assert.equal(updated.owner_org_unit,'学习发展部');assert.ok(updated.related_departments.includes('学习发展部'));
 const profile=await call(`directory/${member.id}`);assert.ok(profile.appointments.some(a=>a.department==='学习发展部'));assert.equal(profile.org_unit,'学习发展部');
 assert.equal((await post('projects',{name:'观远讲堂'})).owner_org_unit,null);
 await post('admin/departments',{name:'学习发展部'},400);await patch(`admin/departments/${training.id}`,{name:'宣传部',expected_version:renamed.version},400);
 const custom=await post('admin/departments',{name:'学术部'});assert.equal((await post('projects',{name:'学术沙龙'})).owner_org_unit,null);
 assert.deepEqual(custom.position_ids,[]);
 const structure=await call('admin/semester-structure'),{current}=structure;
 const updatedStructure=await patch('admin/semester-structure',{...structure,departments:structure.departments.map(d=>d.id===custom.id?{...d,position_ids:[structure.positions.find(p=>p.name==='干事').id]}:d)});
 const version=updatedStructure.departments.find(d=>d.id===custom.id).version;
 const next=current.semester_season==='spring'?{...current,semester_season:'autumn'}:{semester_year:current.semester_year+1,semester_season:'spring'};
 await patch(`directory/${member.id}/appointments`,{expected_version:profile.version,appointments:[...profile.appointments,{department:'学术部',position:'干事',...next}]});
 await call(`admin/departments/${custom.id}?version=${version}`,'DELETE');assert.equal((await call('departments')).some(d=>d.id===custom.id),false);assert.ok((await call(`directory/${member.id}`)).appointments.some(a=>a.department==='学术部'));
 const future=await call('admin/semester-structure?'+new URLSearchParams(next));
 assert.ok(future.departments.some(d=>d.id===custom.id&&!d.deleted_at));
 await patch(`admin/departments/${custom.id}`,{deleted:false,expected_version:version+1});assert.ok((await call('departments')).some(d=>d.id===custom.id));
 const guide=(await call('departments')).find(d=>d.name==='秘书团&指导老师');await patch(`admin/departments/${guide.id}`,{name:'导师组',expected_version:guide.version});const teacher=await post('people',{username:'teacher',display_name:'导师',role:'teacher'});assert.ok(!(await call(`directory/${teacher.id}`)).org_unit);
 const logs=await call('admin/audit');assert.equal(JSON.stringify(logs).includes('new-secret-test-key'),false);
 const logPage1=await call('admin/audit?limit=2&offset=0'),logPage2=await call('admin/audit?limit=2&offset=2');
 assert.equal(logPage1.length,2);assert.equal(logPage2.length,2);assert.equal(logPage1.some(a=>logPage2.some(b=>a.id===b.id)),false);assert.equal('before_data' in logPage1[0],false);
 for(let i=0;i<3;i++){const p=await post('projects',{name:'回收分页'+i});await call('project/'+p.id,'DELETE');}
 const bin1=await call('admin/recycle-bin?limit=2&offset=0'),bin2=await call('admin/recycle-bin?limit=2&offset=2');
 assert.equal(bin1.length,2);assert.equal(bin2.length,1);assert.equal(bin1.some(a=>bin2.some(b=>a.id===b.id)),false);
 assert.deepEqual((await call('admin/recycle-bin')).map(a=>a.id).sort(),[...bin1,...bin2].map(a=>a.id).sort());
 await stop();
 start();await ready();token=(await post('auth/login',{username:'admin',password:'admin12345'})).token;assert.ok((await call('departments')).some(d=>d.name==='学习发展部'));
 console.log(JSON.stringify({platform_settings_protected:true,user_usage:true,missing_usage:true,permissions:true,department_crud:true,rename_relations:true,history_preserved:true,persistence:true}));
}finally{await stop();await new Promise(r=>provider.close(r));}
