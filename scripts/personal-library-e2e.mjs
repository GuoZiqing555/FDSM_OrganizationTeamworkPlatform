import {configureTestOrganization,fixtureAccount} from './test-organization.mjs';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
const dir=await fs.mkdtemp(path.join(os.tmpdir(),'personal-library-'));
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
 await configureTestOrganization((path,options)=>req(admin,path,options?.body,options?.method));
 const user=await req(admin,'people',{username:'lin',password:'testPassword123',display_name:'小林',...fixtureAccount('staff')});
 const token=(await req('','auth/login',{username:'lin',password:'testPassword123'})).token;
 const project=await req(admin,'projects',{name:'新骨营',owner_org_unit:'培训部'}),other=await req(admin,'projects',{name:'其他项目'});
 const event=await req(admin,`projects/${project.id}/events`,{canonical_name:'开营仪式',time_spec:{date:{value:'2026-09-29',certainty:'confirmed'}}});
 const make=(title,workspace={},template_key='note',project_id=project.id)=>req(admin,'tasks',{project_id,event_id:project_id===project.id?event.id:undefined,title,template_key,workspace});
 const unassigned=await make('部门任务');
 const assigned=await make('我的任务',{assignee_ids:[user.id]});
 const ownComponent={id:'text',type:'text',label:'名单',state:'todo',text:'',asset_ids:[],assignee_ids:[user.id]};
 const sibling={...ownComponent,id:'other',assignee_ids:[]};
 const child=await make('我的子任务',{state:'done',components:[ownComponent,sibling]});
 const done=await make('已办任务',{state:'done',assignee_ids:[user.id]});
 const confidential=await make('秘密策划案',{allowed_tags:['管理员专属']},'plan');
 const review=await make('送审任务',{components:[{...ownComponent,id:'review',type:'review',label:'送审'},sibling]});
 let inbox=await req(token,'my-tasks');eq(inbox.handling.some(t=>t.id===unassigned.id),false);eq(inbox.handling.some(t=>t.id===assigned.id),true);eq(inbox.handling.some(t=>t.id===child.id),true);eq(inbox.handling.some(t=>t.id===done.id),false);eq(inbox.handling.some(t=>t.id===review.id),false);eq(inbox.review.length,0);
 const round=await req(admin,`tasks/${review.id}/reviews`,{component_id:'review'});
 inbox=await req(token,'my-tasks');eq(inbox.review.map(t=>t.id),[review.id]);
 await req(token,`tasks/${review.id}/reviews/${round.round_id}/actions`,{action:'commented',comment:'已核对'});eq((await req(token,'my-tasks')).review.length,0);
 const calendar=await req(token,'calendar');eq(calendar.dated.find(t=>t.id===assigned.id).is_mine,true);eq(calendar.dated.find(t=>t.id===unassigned.id).is_mine,false);eq(calendar.dated.find(t=>t.id===child.id).is_mine,true);eq(calendar.dated.some(t=>t.id===confidential.id),false);
 const plan=await make('第七期活动方案',{},'plan'),news=await make('通讯稿',{},'news',other.id);
 async function upload(who,route,name,asset_id){const form=new FormData();form.append('file',new Blob(['内容']),'sample-'+name);if(asset_id)form.append('asset_id',asset_id);return req(who,route,form);}
 const first=await upload(admin,`tasks/${plan.id}/assets`,'v1.txt');
 const policy=(mode,account_ids=[])=>({mode,account_ids,tags:[],departments:[]});
 await req(admin,'assets/'+first.asset_id+'/permissions',{view_policy:policy('authenticated'),edit_policy:policy('restricted',[user.id])},'PATCH');
 const second=await upload(token,'assets/upload','v2.txt',first.asset_id);
 await upload(admin,`tasks/${news.id}/assets`,'news.txt');
 await upload(admin,`tasks/${confidential.id}/assets`,'secret.txt');
 await upload(token,'assets/upload','independent.txt');
 const library=await req(token,'asset-library');eq(library.total,4);eq(library.items.some(i=>i.title.includes('secret')),false);eq(library.types.some(t=>t.id==='plan'&&t.name==='策划案'),true);
 eq((await req(token,'asset-library?type=plan')).total,2);
 eq((await req(token,`asset-library?type=plan&project=${other.id}`)).total,0);
 const byPerson=await req(token,`asset-library?type=plan&person=${user.id}`);eq(byPerson.total,1);eq(byPerson.items[0].version_id,second.version_id);
 const searched=await req(token,'asset-library?search=v1.txt');eq(searched.total,2);eq(searched.items.some(i=>i.version_id===first.version_id),true);
 const date=new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Shanghai'});
 eq((await req(token,`asset-library?from=${date}&to=${date}&person=${user.id}`)).total,2);
 eq((await req(token,'asset-library?to=2000-01-01')).total,0);
 await req(token,'asset-library?from=2026-02-30',undefined,'GET',400);
 await req(token,'asset-library?from=2026-10-01&to=2026-09-01',undefined,'GET',400);
 eq((await fetch(`${base}/assets/${first.asset_id}/versions/${first.version_id}/download`,{headers:{Authorization:`Bearer ${token}`}})).status,200);
 await req(admin,`event/${event.id}`,undefined,'DELETE');
 eq((await req(token,'my-tasks')).handling.length,0);
 eq((await req(token,`asset-library?project=${project.id}`)).total,0);
 console.log(`Personal inbox/library E2E: ${assertions} assertions passed; isolated data: ${dir}`);
}catch(e){console.error(logs.slice(-4000));throw e;}finally{server.kill();}
