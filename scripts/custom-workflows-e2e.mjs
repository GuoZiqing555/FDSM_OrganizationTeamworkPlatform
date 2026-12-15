// Real services against a disposable database. Never uses the application's data.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {randomUUID} from 'node:crypto';
import * as Y from 'yjs';
const dir=await fs.mkdtemp(path.join(os.tmpdir(),'org-custom-workflows-'));
Object.assign(process.env,{NODE_ENV:'test',DATA_DIR:dir,DATABASE_URL:'',S3_BUCKET:'',AI_API_KEY:'',OPENAI_API_KEY:'',VIRUS_SCAN_COMMAND:''});
const require=createRequire(import.meta.url);
const {db,one,many}=require('../apps/api/dist/db.js');
const {createProject,createEvent,createTask,updateTask,taskDetail,projectDetail,softDelete,restore}=require('../apps/api/dist/work.js');
const {storeFile,uploadTaskAsset,attachTaskUpload,linkAsset,updateAssetPermissions}=require('../apps/api/dist/assets.js');
const {createDocument}=require('../apps/api/dist/online-documents.js');
const {submitTaskReview,actOnTaskReview,withdrawTaskReview,taskReviews}=require('../apps/api/dist/task-review.js');
const {resolveBindings,eventSheetSnapshot}=require('../apps/api/dist/sheet-bindings.js');
let checks=0;
const eq=(a,b,label)=>{assert.deepEqual(a,b,label);checks++;};
const rejects=async(fn,status)=>{await assert.rejects(fn,e=>e.getStatus?.()===status);checks++;};
const c=(id,type,extra={})=>({id,type,label:id,state:'todo',text:'',asset_ids:[],assignee_ids:[],...extra});
const file=(name,text)=>({originalname:name,buffer:Buffer.from(text)});
try{
 await db.init();
 const actor=async(role,name)=>{const a={id:randomUUID(),role,username:name,display_name:name};await db.query('INSERT INTO accounts(id,username,password_hash,role,display_name) VALUES($1,$2,$3,$4,$5)',[a.id,name,'unused',role,name]);return a;};
 const admin=await actor('admin','admin'),staff=await actor('staff','staff'),reviewer=await actor('teacher','reviewer');
 const project=await createProject(admin,{name:'Custom operations'});
 const event=await createEvent(admin,{project_id:project.id,canonical_name:'Online event',event_type:'online_activity',time_spec:{date:{value:'2030-11-01',certainty:'confirmed'}},location_spec:{value:'Old venue'}});
 const task=await createTask(admin,{project_id:project.id,event_id:event.id,title:'Custom material',template_key:'blank-3'});
 const get=()=>taskDetail(admin,task.id);
 const edit=async(body)=>updateTask(admin,task.id,{expected_version:(await get()).version,...body});

 // Multiple upload components require an explicit destination; deleted IDs cannot be reused for a different type.
 const a=c('upload-a','upload'),b=c('upload-b','upload'),d=c('doc','document');
 await edit({workspace:{components:[a,b,d]}});
 await rejects(()=>uploadTaskAsset(admin,task.id,file('ambiguous.txt','x')),400);
 eq((await get()).uploads.length,0);
 const uploaded=await uploadTaskAsset(admin,task.id,file('v1.txt','first'),b.id);
 eq((await get()).uploads[0].component_id,b.id);
 const doc=await createDocument(admin,{kind:'word',title:'Bound',task_id:task.id,component_id:d.id});
 await edit({workspace:{components:[a]}});
 await rejects(()=>edit({workspace:{components:[a,c(d.id,'upload')]}}),400);
 let t=await get();await edit({workspace:{components:[a,...t.workspace.removed_components]}});
 eq((await get()).uploads[0].component_id,b.id,'restoring a component retains upload destination');
 eq((await one('SELECT component_id FROM online_documents WHERE id=$1',[doc.id])).component_id,d.id);
 const second=await storeFile(admin,file('v2.txt','second'),uploaded.asset_id);
 eq((await get()).uploads.map(u=>u.version_id),[uploaded.version_id],'library versions are not silently task upload records');
 await db.transaction(tx=>attachTaskUpload(admin,task.id,second,b.id,tx));
 eq((await get()).uploads.length,2,'explicitly archiving a later version works');
 await rejects(()=>db.transaction(tx=>attachTaskUpload(admin,task.id,second,a.id,tx)),400);
 await rejects(()=>edit({event_id:randomUUID()}),400);

 // Removing other components moves the remaining assignees to the visible main control once.
 await edit({workspace:{components:[c('text','text',{assignee_ids:[staff.id]}),a],assignee_ids:[]}});
 await edit({workspace:{components:[c('text','text',{assignee_ids:[staff.id]})]}});
 eq((await get()).workspace.assignee_ids,[staff.id]);eq((await get()).workspace.components[0].assignee_ids,[]);
 await edit({workspace:{assignee_ids:[]}});eq((await get()).workspace.assignee_ids,[],'a hidden child cannot re-add the removed assignee');
 const deletedAssignee=await actor('staff','deleted-assignee');await db.query('UPDATE accounts SET deleted_at=now() WHERE id=$1',[deletedAssignee.id]);
 await rejects(()=>edit({workspace:{assignee_ids:[deletedAssignee.id]}}),400);
 const old=(await get()).version;await softDelete(admin,'task',task.id);await restore(admin,'task',task.id);
 await rejects(()=>updateTask(admin,task.id,{expected_version:old,title:'Stale'}),409);

 // A deleted reviewer cannot trap a round forever. Withdrawal removes the round and permits retry.
 const reviewTask=await createTask(admin,{project_id:project.id,event_id:event.id,title:'Review',workspace:{components:[c('review','review')],assignee_ids:[reviewer.id]}});
 const round=await submitTaskReview(admin,reviewTask.id,{component_id:'review'});
 await rejects(()=>withdrawTaskReview(staff,reviewTask.id,round.round_id),403);
 await db.query('UPDATE accounts SET deleted_at=now() WHERE id=$1',[reviewer.id]);
 await withdrawTaskReview(admin,reviewTask.id,round.round_id);
 eq((await taskReviews(admin,reviewTask.id)).length,0);
 await rejects(()=>actOnTaskReview(admin,reviewTask.id,round.round_id,{action:'commented',comment:'核对完成'}),404);
 let rt=await taskDetail(admin,reviewTask.id);await updateTask(admin,reviewTask.id,{expected_version:rt.version,workspace:{assignee_ids:[staff.id]}});
 const retry=await submitTaskReview(admin,reviewTask.id,{component_id:'review'});await actOnTaskReview(staff,reviewTask.id,retry.round_id,{action:'commented',comment:'核对完成'});
 eq((await taskReviews(admin,reviewTask.id))[0].status,'completed');
 eq((await taskDetail(admin,reviewTask.id)).workspace.state,'in_progress');

 // Later features resolve live bindings by ID, including custom material tasks.
 const sheet=new Y.Doc();sheet.getMap('relations').set('0:0',{kind:'task',id:task.id});
 await edit({title:'Renamed custom task'});eq((await resolveBindings(admin,sheet))['0:0'].label,'Renamed custom task');
 await softDelete(admin,'task',task.id);eq((await resolveBindings(admin,sheet))['0:0'].unavailable,true);await restore(admin,'task',task.id);
 eq((await resolveBindings(admin,sheet))['0:0'].label,'Renamed custom task');sheet.destroy();
 const snapshot=await eventSheetSnapshot(admin,event.id);eq([...snapshot.doc.getMap('relations')].some(([key,r])=>key.startsWith('materials|')&&r.id===task.id),true);snapshot.doc.destroy();

 console.log(`Custom workflow robustness: ${checks} assertions passed. Isolated data: ${dir}`);
}finally{await db.close();}
