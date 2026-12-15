import {configureTestOrganization,fixtureAccount} from './test-organization.mjs';
// Uses only an isolated temporary database and local API; no AI provider needed.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
const dir=await fs.mkdtemp(path.join(os.tmpdir(),'org-robustness-'));
const port=24000+Math.floor(Math.random()*4000),base=`http://127.0.0.1:${port}/api`;
const server=spawn(process.execPath,['apps/api/dist/main.js'],{env:{...process.env,PORT:String(port),HOST:'127.0.0.1',DATA_DIR:dir,NODE_ENV:'test',BOOTSTRAP_ADMIN_PASSWORD:'admin12345',DATABASE_URL:'',AI_API_KEY:'',OPENAI_API_KEY:'',S3_BUCKET:'',VIRUS_SCAN_COMMAND:''},stdio:['ignore','pipe','pipe']});
let log='',checks=0,admin='';server.stdout.on('data',d=>log=(log+d).slice(-6000));server.stderr.on('data',d=>log=(log+d).slice(-6000));
function eq(actual,expected,label){assert.deepEqual(actual,expected,label);checks++;}
async function req(route,body,method=body===undefined?'GET':'POST',status=method==='POST'?201:200,token=admin){
 const response=await fetch(`${base}/${route}`,{method,headers:{...(token?{Authorization:`Bearer ${token}`} : {}),...(body instanceof FormData?{}:{'Content-Type':'application/json'})},body:body===undefined?undefined:body instanceof FormData?body:JSON.stringify(body)});
 const text=await response.text();let value;try{value=JSON.parse(text);}catch{value=text;}
 eq(response.status,status,`${method} ${route}: ${text.slice(0,1000)}`);return value;
}
const login=(username,password)=>req('auth/login',{username,password},'POST',201,'');
const edit=async(id,body)=>req(`tasks/${id}`,{expected_version:(await req(`tasks/${id}`)).version,...body},'PATCH');
const upload=async(id,name,data,component_id)=>{const body=new FormData();body.append('file',new Blob([data]),name);if(component_id)body.append('component_id',component_id);return req(`tasks/${id}/assets`,body);};
try{
 let ready=false;for(let i=0;i<240;i++){if(server.exitCode!==null)throw Error(log);try{if((await fetch(`${base}/health`)).ok){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,250));}assert.ok(ready,'API startup');
 admin=(await login('admin','admin12345')).token;
 await req('tasks/not-a-valid-id',undefined,'GET',400);
 await req('auth/login',{username:'admin',password:{}},'POST',401,'');
 await configureTestOrganization((path,options)=>req(path,options?.body,options?.method));
 const staff=await req('people',{username:'member',display_name:'同学',...fixtureAccount('staff')}),staffToken=(await login('member','12345')).token;
 const project=await req('projects',{name:'关联组合检查'});
 const event=await req(`projects/${project.id}/events`,{canonical_name:'活动',time_spec:{date:{value:'2030-05-06',certainty:'confirmed'}}});
 const task=await req('tasks',{project_id:project.id,event_id:event.id,title:'测试任务',template_key:'note'});
 await req(`tasks/${task.id}`,{expected_version:task.version,workspace:{steps:[null]}},'PATCH',400);
 let detail=await req(`tasks/${task.id}`);
 const component=detail.workspace.components[0];
 await edit(task.id,{workspace:{assignee_ids:[staff.id]}});
 await req(`people/${staff.id}`,undefined,'DELETE');
 await edit(task.id,{title:'人员删除后仍能编辑'});
 await req('tasks',{project_id:project.id,event_id:event.id,title:'不能新增失效关联',workspace:{assignee_ids:[staff.id]}},'POST',400);
 eq((await req(`projects/${project.id}`)).tasks.some(t=>t.title==='不能新增失效关联'),false,'creation rolls back on invalid references');
 await req('me',undefined,'GET',401,staffToken);
 eq((await req('admin/recycle-bin')).some(item=>item.type==='account'&&item.id===staff.id),true);
 await req(`admin/restore/account/${staff.id}`,{});
 eq((await req('directory')).some(person=>person.account_id===staff.id||person.id===staff.id),true,'restored account profile visible');
 await req('me',undefined,'GET',401,staffToken);

 // Stale writes must not clobber a newer state; exactly one concurrent edit wins.
 detail=await req(`tasks/${task.id}`);
 await req(`tasks/${task.id}`,{expected_version:detail.version,title:'较新名称'},'PATCH');
 await req(`tasks/${task.id}`,{expected_version:detail.version,title:'过时名称'},'PATCH',409);
 eq((await req(`tasks/${task.id}`)).title,'较新名称');
 const ev=await req(`events/${event.id}`);
 const concurrent=await Promise.all(['甲','乙'].map(name=>fetch(`${base}/events/${event.id}`,{method:'PATCH',headers:{Authorization:`Bearer ${admin}`,'Content-Type':'application/json'},body:JSON.stringify({expected_version:ev.version,canonical_name:name})})));
 eq(concurrent.map(r=>r.status).sort(),[200,409],'concurrent event writes are serialized');
 const dated=await req('tasks',{project_id:project.id,event_id:event.id,title:'日期',template_key:'date'});
 let dd=await req(`tasks/${dated.id}`);
 await req(`tasks/${dated.id}`,{expected_version:dd.version,event_expected_version:dd.event.version,event_time_spec:{date:{value:'2030-07-09',certainty:'tentative'}}},'PATCH');
 eq((await req(`events/${event.id}`)).time_spec.date.value,'2030-07-09','task edits event time');
 eq((await req(`tasks/${task.id}`)).deadline_spec.effective_date,'2030-07-09','event edit propagates inherited deadline');

 // Component removal is reversible without regenerating document identities.
 const dc={id:randomUUID(),type:'document',label:'活动文件',state:'todo',asset_ids:[],assignee_ids:[]};
 await edit(task.id,{workspace:{components:[component,dc]}});
 const doc=await req('documents',{kind:'word',title:'绑定文档',task_id:task.id,component_id:dc.id});
 await edit(task.id,{workspace:{components:[component]}});
 await req(`documents/${doc.id}`,undefined,'GET',404);
 detail=await req(`tasks/${task.id}`);eq(detail.workspace.removed_components[0].id,dc.id,'removed component snapshot retained');
 await edit(task.id,{workspace:{components:[component,detail.workspace.removed_components[0]]}});
 eq((await req(`documents/${doc.id}`)).id,doc.id,'restored component rebinds original document');
 await req(`documents/${doc.id}`,undefined,'DELETE');
 eq((await req('admin/recycle-bin')).some(item=>item.type==='document'&&item.id===doc.id),true);
 await req(`admin/restore/document/${doc.id}`,{});eq((await req(`documents/${doc.id}`)).id,doc.id);

 // Gallery, file library and task history must all follow the same deletion.
 const photo=await req('tasks',{project_id:project.id,event_id:event.id,title:'活动照片',template_key:'upload'});
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64');
 const zip=new JSZip();zip.file('a/同名.png',png);zip.file('b/同名.png',png);zip.file('无效.png','invalid');
 const file=await upload(photo.id,'照片.zip',await zip.generateAsync({type:'nodebuffer'}));
 const gallery=()=>req(`media?project=${project.id}&kind=photography`);
 let entries=await gallery();eq(entries.length,2,'same basename preserved');
 await req(`media/${entries[0].id}`,undefined,'DELETE');eq((await gallery()).length,0);
 eq((await req(`tasks/${photo.id}`)).uploads[0].gallery_excluded,true);
 await req(`admin/restore/media/${entries[0].id}`,{});eq((await gallery()).length,2);
 await req(`asset/${file.asset_id}`,undefined,'DELETE');eq((await gallery()).length,0);
 eq((await req('admin/recycle-bin')).some(item=>item.type==='asset'&&item.id===file.asset_id),true);
 eq((await req(`tasks/${photo.id}`)).uploads.length,0);
 await req(`assets/${file.asset_id}/download`,undefined,'GET',404);
 await req(`admin/restore/asset/${file.asset_id}`,{});eq((await gallery()).length,2);eq((await req(`tasks/${photo.id}`)).uploads.length,1);

 // Missing/invalid input and over-expansion fail without crashing the API.
 await req(`tasks/${photo.id}/assets`,new FormData(),'POST',400);
 const oversized=new JSZip();oversized.file('大图片.png',Buffer.alloc(21*1024*1024));
 const big=await upload(photo.id,'压缩大图.zip',await oversized.generateAsync({type:'nodebuffer',compression:'DEFLATE'}));
 eq(Boolean(big.gallery_warning),true,'bounded inflation returns a recoverable warning');
 eq((await req(`tasks/${photo.id}`)).uploads.length,2,'original archive retained');
 const libraryFile=new FormData();libraryFile.append('file',new Blob([png]),'原图.png');
 const linked=await req('assets/upload',libraryFile);
 await req(`assets/${linked.asset_id}/relations`,{type:'task',target_id:photo.id});
 let linkedMedia=[];for(let i=0;i<60;i++){linkedMedia=(await gallery()).filter(m=>m.asset_id===linked.asset_id);if(linkedMedia.length)break;await new Promise(r=>setTimeout(r,200));}
 eq(linkedMedia.length,1,'later linking a library file indexes it into the gallery');
 const revision=new FormData();revision.append('asset_id',linked.asset_id);revision.append('file',new Blob([png]),'替换文件名.png');
 const linkedVersion=await req('assets/upload',revision);
 for(let i=0;i<60;i++){linkedMedia=(await gallery()).filter(m=>m.asset_id===linked.asset_id);if(linkedMedia.length===2)break;await new Promise(r=>setTimeout(r,200));}
 eq(linkedMedia.length,2,'uploading a later library version updates linked gallery');
 eq(linkedMedia.find(m=>m.version_id===linkedVersion.version_id)?.entry_name,'替换文件名.png','version filename is not stale');

 // Existing deleted references cannot block unrelated changes; new restricted
 // file references must respect the file policy, not just task tags.
 const ref={id:'reference',type:'download',label:'参考',state:'todo',asset_ids:[file.asset_id],assignee_ids:[]};
 await edit(task.id,{workspace:{components:[component,dc,ref]}});await req(`asset/${file.asset_id}`,undefined,'DELETE');
 await edit(task.id,{title:'文件删除后仍能编辑'});
 const other=await req('people',{username:'other',display_name:'同学',...fixtureAccount('staff')}),otherToken=(await login('other','12345')).token;
 await req(`admin/restore/asset/${file.asset_id}`,{});
 const adminId=(await req('me')).id;
 await req(`people/${adminId}`,{identity:'干事'},'PATCH',400);
 await req(`assets/${file.asset_id}/permissions`,{view_policy:{mode:'restricted',tags:[],departments:[],account_ids:[adminId]},edit_policy:{mode:'restricted',tags:[],departments:[],account_ids:[adminId]}},'PATCH');
 await req('tasks',{project_id:project.id,event_id:event.id,title:'禁止泄露',workspace:{components:[ref]}},'POST',404,otherToken);

 // Links disappear when their parent event is removed, and return on restore.
 const poster=await req('tasks',{project_id:project.id,event_id:event.id,title:'推送链接',template_key:'note',workspace:{portfolio:'design',components:[{...component,text:'https://example.com/article'}]}});
 eq((await req(`media?project=${project.id}&kind=design`)).some(m=>m.task_id===poster.id),true);
 await req(`task/${task.id}`,undefined,'DELETE');await req(`event/${event.id}`,undefined,'DELETE');
 await req(`admin/restore/task/${task.id}`,{},'POST',409);
 eq((await req(`media?project=${project.id}&kind=design`)).length,0);
 await req(`admin/restore/event/${event.id}`,{});await req(`admin/restore/task/${task.id}`,{});
 eq((await req(`documents/${doc.id}`)).id,doc.id);
 eq((await req(`media?project=${project.id}&kind=design`)).some(m=>m.task_id===poster.id),true);

 // Password reset revokes old bearer tokens, including immediately after reset.
 await req(`people/${other.id}/reset-password`,{});
 await req('me',undefined,'GET',401,otherToken);
 const fresh=(await login('other','12345')).token;await req('me',undefined,'GET',200,fresh);
 const noticeTask=await req('tasks',{project_id:project.id,event_id:event.id,title:'分工通知一致性',template_key:'note',workspace:{assignee_ids:[other.id]}});
 await edit(noticeTask.id,{workspace:{assignee_ids:[]}});await edit(noticeTask.id,{notes:'无关修改不能重复发送分工通知'});
 let notices=[];for(let i=0;i<60;i++){const page=await req('notifications',undefined,'GET',200,fresh);notices=page.items.filter(n=>n.kind==='assignment'&&n.title.includes('分工通知一致性'));if(notices.length>=2)break;await new Promise(r=>setTimeout(r,200));}
 eq(notices.length,2,'each assignment change has one notification');eq(notices.some(n=>n.title.includes('新增负责')),true);eq(notices.some(n=>n.title.includes('取消负责')),true);
 const passwordChanges=await Promise.all(['NewPasswordAlpha','NewPasswordBeta'].map(new_password=>fetch(`${base}/me/password`,{method:'PATCH',headers:{Authorization:`Bearer ${fresh}`,'Content-Type':'application/json'},body:JSON.stringify({current_password:'12345',new_password})})));
 eq(passwordChanges.filter(r=>r.status===200).length,1,'only one concurrent password change wins');
 eq(passwordChanges.every(r=>[200,401,409].includes(r.status)),true);
 await req('me',undefined,'GET',200,fresh);
 const assignedEvent=await req(`projects/${project.id}/events`,{canonical_name:'独立分工'});
 await req('tasks',{project_id:project.id,event_id:assignedEvent.id,title:'唯一关联',template_key:'note',workspace:{assignee_ids:[other.id]}});
 eq((await req('projects',undefined,'GET',200,fresh)).find(p=>p.id===project.id).is_related,true);
 await req(`event/${assignedEvent.id}`,undefined,'DELETE');
 eq((await req('projects',undefined,'GET',200,fresh)).find(p=>p.id===project.id).is_related,false,'removed event no longer contributes phantom project membership');
 await req(`admin/restore/event/${assignedEvent.id}`,{});
 eq((await req('projects',undefined,'GET',200,fresh)).find(p=>p.id===project.id).is_related,true);
 console.log(`Robustness E2E passed: ${checks} assertions. Isolated data: ${dir}`);
}catch(error){console.error(log);throw error;}finally{server.kill();}
