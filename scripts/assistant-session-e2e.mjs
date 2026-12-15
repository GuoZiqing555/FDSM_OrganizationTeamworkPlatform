import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';

const responses=[
  {mode:'clarify',reason:'',question:'请确认要继续处理吗？',answer:'',choices:[{id:'yes',label:'是',description:'继续处理'},{id:'no',label:'否',description:'调整要求'}],targets:[],operations:[]},
  {mode:'answer',reason:'',question:'',answer:'已根据你的确认继续处理。',choices:[],targets:[],operations:[]},
];
let modelCalls=0,secondInput='',expectedContent='';
const model=createServer(async(req,res)=>{
  let body='';for await(const chunk of req)body+=chunk;
  try{
    const parsed=JSON.parse(body);modelCalls++;
    if(modelCalls===2){secondInput=JSON.stringify(parsed.input);assert.match(secondInput,/第一轮请求/);assert.match(secondInput,/prior_runs/);}
    if(expectedContent&&parsed.input.some(i=>String(i.content).includes('tool_result'))){assert.ok(JSON.stringify(parsed.input).includes(expectedContent),'Model must receive extracted file content');expectedContent='';}
    const response=responses.shift();assert.ok(response,'unexpected model call');
    res.writeHead(200,{'Content-Type':'application/json'});
    res.end(JSON.stringify({id:`resp_${modelCalls}`,object:'response',status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_text',text:JSON.stringify(response),annotations:[]}]}]}));
  }catch(error){res.writeHead(500,{'Content-Type':'application/json'});res.end(JSON.stringify({error:{message:error.message}}));}
});
await new Promise(resolve=>model.listen(0,'127.0.0.1',resolve));
const port=5300+Math.floor(Math.random()*300),base=`http://127.0.0.1:${port}/api`,dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'org-assistant-session-'));
const child=spawn(process.execPath,['apps/api/dist/main.js'],{cwd:process.cwd(),env:{...process.env,NODE_ENV:'test',PORT:String(port),API_HOST:'127.0.0.1',DATA_DIR:dataDir,BOOTSTRAP_ADMIN_PASSWORD:'admin12345',AI_API_KEY:'test-only',OPENAI_API_KEY:'',AI_BASE_URL:`http://127.0.0.1:${model.address().port}/v1`,AI_MODEL:'test-model',DATABASE_URL:'',S3_BUCKET:'',VIRUS_SCAN_COMMAND:''},stdio:['ignore','pipe','pipe']});
let output='';child.stdout.on('data',x=>output=(output+x).slice(-5000));child.stderr.on('data',x=>output=(output+x).slice(-5000));
async function call(route,method='GET',body,expected=200,token=''){
  const response=await fetch(`${base}/${route}`,{method,headers:{...(token?{Authorization:`Bearer ${token}`}:{'X-Test':'anonymous'}),...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
  const result=await response.json();assert.equal(response.status,expected,`${route}: ${JSON.stringify(result)}`);return result;
}
const post=(route,body,expected=201,token='')=>call(route,'POST',body,expected,token);
const reply=(mode,rest={})=>({mode,selection_scope:'single',reason:'',question:'',answer:'',choices:[],targets:[],operations:[],...rest});
async function waitRun(id,token){for(let i=0;i<100;i++){const run=await call(`ai/runs/${id}`,'GET',undefined,200,token);if(!['queued','running'].includes(run.status))return run;await new Promise(r=>setTimeout(r,80));}throw Error(`timed out: ${output}`);}
try{
  let ready=false;
  for(let i=0;i<180;i++){if(child.exitCode!==null)throw Error(output);try{if((await fetch(`${base}/health`)).ok){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,200));}
  assert.ok(ready,output);
  const firstLogin=await post('auth/login',{username:'admin',password:'admin12345'});
  const token=firstLogin.token;assert.ok(firstLogin.conversation_id);
  const first=await waitRun((await post('ai/runs',{text:'第一轮请求：项目还不存在，请先确认'} ,201,token)).id,token);
  assert.equal(first.status,'completed',JSON.stringify(first));assert.equal(first.turn_index,0);assert.equal(first.conversation_id,firstLogin.conversation_id);assert.equal(first.progress.at(-1).choices.length,2);
  const second=await waitRun((await post('ai/runs',{text:'是',conversation_id:first.conversation_id},201,token)).id,token);
  assert.equal(second.status,'completed',JSON.stringify(second));assert.equal(second.turn_index,1);assert.match(second.progress.at(-1).message,/继续/);assert.ok(second.parent_run_id===undefined||second.parent_run_id);
  // A follow-up can cite the original user request; approvals then resume once.
  const request='党建大例会暂定在11月中旬，需要提上日程了';
  responses.push(reply('clarify',{question:'先创建党建大例会项目吗？',choices:[{id:'yes',label:'是',description:'创建项目后继续安排'}]}));
  await waitRun((await post('ai/runs',{text:request},201,token)).id,token);
  responses.push(reply('changes',{remaining_goal:'确认新建项目并汇报日期仍待确定',operations:[{kind:'project.create',payload_json:JSON.stringify({name:'党建大例会',summary:'暂定在11月中旬'}),evidence:request}]}));
  const creation=await waitRun((await post('ai/runs',{text:'是'},201,token)).id,token);
  assert.equal(creation.status,'completed',JSON.stringify(creation));assert.equal(creation.proposal_ids.length,1);
  const proposal=await call(`proposals/${creation.proposal_ids[0]}`,'GET',undefined,200,token);
  assert.equal((await post(`ai/proposals/${proposal.id}/resume`,{},201,token)).resumed,false,'Pending approval cannot resume');
  for(const item of proposal.items)await post(`proposals/items/${item.id}/review`,{decision:'accepted',expected_revision:proposal.revision},201,token);
  // The server schedules remaining work after commit, without replaying a clarification answer.
  responses.push(reply('answer',{answer:'项目已创建，11月中旬的具体日期仍待确认。'}));
  const executed=await fetch(`${base}/proposals/${proposal.id}/execute`,{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json','Idempotency-Key':crypto.randomUUID()},body:JSON.stringify({expected_revision:proposal.revision})});
  assert.equal(executed.status,201);const result=await executed.json();const projectId=result.results[0].entity_id;
  const resumed=await post(`ai/proposals/${proposal.id}/resume`,{},201,token);assert.equal(resumed.resumed,true);
  const continued=await waitRun(resumed.id,token);assert.equal(continued.status,'completed',JSON.stringify(continued));assert.equal(continued.input.kind,'continuation');
  assert.equal((await post(`ai/proposals/${proposal.id}/resume`,{},201,token)).id,resumed.id,'Repeated approval callback must be idempotent');
  const auditContinuation=await call(`admin/ai/audit?run_id=${resumed.id}`,'GET',undefined,200,token);
  assert.equal(auditContinuation.run.parent_run_id,creation.id);assert.equal(auditContinuation.run.context.approval_feedback.items[0].execution_status,'completed');
  assert.ok(auditContinuation.trace.some(t=>t.kind==='model_request'&&JSON.stringify(t.data.input).includes('remaining_goal')));
  responses.push(reply('changes',{operations:[{kind:'project.create',payload_json:JSON.stringify({name:'测试待拒绝项目'}),evidence:'创建测试待拒绝项目'}]}));
  const rejectedRun=await waitRun((await post('ai/runs',{text:'创建测试待拒绝项目'},201,token)).id,token);
  const rejectProposal=await call(`proposals/${rejectedRun.proposal_ids[0]}`,'GET',undefined,200,token);
  for(const item of rejectProposal.items)await post(`proposals/items/${item.id}/review`,{decision:'rejected',expected_revision:rejectProposal.revision},201,token);
  const rejectedResume=await post(`ai/proposals/${rejectProposal.id}/resume`,{},201,token);
  assert.equal(rejectedResume.resumed,false,'Rejected changes are not silently recreated');
  // Retrieval reads real stored DOCX/PDF content, not only filenames.
  const zip=new JSZip();zip.file('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  zip.file('word/document.xml','<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>DOCX agenda: opening, lecture, discussion.</w:t></w:r></w:p></w:body></w:document>');
  const stream='BT /F1 12 Tf 20 80 Td (PDF agenda: opening, lecture, discussion.) Tj ET';
  const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 120] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`];
  let pdf='%PDF-1.4\n';const offsets=[0];for(let i=0;i<objects.length;i++){offsets.push(pdf.length);pdf+=`${i+1} 0 obj\n${objects[i]}\nendobj\n`;}const xref=pdf.length;pdf+=`xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map(o=>String(o).padStart(10,'0')+' 00000 n ').join('\n')}\ntrailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  for(const [name,mime,buffer,content] of [
    ['agenda.docx','application/vnd.openxmlformats-officedocument.wordprocessingml.document',await zip.generateAsync({type:'nodebuffer'}),'DOCX agenda'],
    ['agenda.pdf','application/pdf',Buffer.from(pdf),'PDF agenda'],
  ]){
    const form=new FormData();form.append('file',new Blob([buffer],{type:mime}),name);
    const upload=await fetch(`${base}/assets/upload`,{method:'POST',headers:{Authorization:`Bearer ${token}`},body:form});assert.equal(upload.status,201);const asset=await upload.json();
    expectedContent=content;
    responses.push(reply('inspect',{targets:[{type:'asset',id:asset.asset_id}]}),reply('answer',{answer:'流程包括开场、授课、讨论。',targets:[{type:'asset',id:asset.asset_id}]}));
    const read=await waitRun((await post('ai/runs',{text:`请读取 ${name} 的活动流程`},201,token)).id,token);
    assert.equal(read.status,'completed',JSON.stringify(read));assert.equal(expectedContent,'');
  }
  const events=[];
  for(const year of [2025,2026]){const p=await post('projects',{name:'多期项目',semester_year:year,semester_season:'autumn'},201,token);events.push(await post(`projects/${p.id}/events`,{canonical_name:'开营仪式'},201,token));}
  const targets=events.map(e=>({type:'event',id:e.id}));
  responses.push(reply('inspect',{targets}),reply('answer',{targets,answer:'所有活动都未定时间。'}));
  const ambiguous=await waitRun((await post('ai/runs',{text:'多期项目的开营仪式是什么时候'},201,token)).id,token);
  assert.equal(ambiguous.status,'completed');assert.equal(ambiguous.progress.at(-1).choices.length,3);
  assert.ok(ambiguous.progress.at(-1).choices.some(c=>c.label.includes('25年秋季学期')&&c.label.includes('已结束')));
  responses.push(reply('inspect',{targets}),reply('answer',{selection_scope:'comparison',targets,answer:'两期活动时间均未确定。'}));
  const compare=await waitRun((await post('ai/runs',{text:'对比这些项目'},201,token)).id,token);
  assert.equal(compare.status,'completed');assert.equal(compare.progress.at(-1).choices.length,0);assert.equal(compare.progress.at(-1).links.length,2);
  const newLogin=await post('auth/login',{username:'admin',password:'admin12345'});
  assert.notEqual(newLogin.conversation_id,firstLogin.conversation_id);
  await post('ai/runs',{text:'继续使用旧上下文',conversation_id:first.conversation_id},409,newLogin.token);
  assert.equal((await call('ai/runs','GET',undefined,200,newLogin.token)).length,0,'Old runs are not returned to a new login');
  assert.equal((await post(`ai/proposals/${proposal.id}/resume`,{},201,newLogin.token)).reason,'login_ended');
  const audit=await call(`admin/ai/audit?run_id=${first.id}`,'GET',undefined,200,newLogin.token);
  assert.equal(audit.run.id,first.id);assert.ok(audit.trace.some(x=>x.kind==='user_message'));assert.ok(audit.trace.some(x=>x.kind==='progress'));
  assert.ok(audit.trace.some(t=>t.kind==='model_request'));assert.ok(audit.trace.some(t=>t.kind==='model_response'));
  console.log(JSON.stringify({assistant_session:true,multi_turn:true,context_forwarded:true,approval_resume:true,rejection_resume:true,resume_idempotency:true,prior_evidence:true,docx_pdf_content:true,semester_choices:true,comparison:true,login_isolation:true,audit_trace:true,modelCalls}));
}finally{
  if(child.exitCode===null&&child.signalCode===null){const stopped=new Promise(resolve=>child.once('exit',resolve));child.kill();await stopped;}
  await new Promise(resolve=>model.close(resolve));
}
