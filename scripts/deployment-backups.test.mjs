import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,rm,writeFile,readFile,stat,unlink} from 'node:fs/promises';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {Readable} from 'node:stream';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {organizationTransfers,snapshotPlan} from './deployment-backups.mjs';
import {unlockDirectory,listSnapshots} from './backup-directory.mjs';

async function fixture(t){
  const root=await mkdtemp(path.join(tmpdir(),'org-transfer-'));
  t.after(()=>rm(root,{recursive:true,force:true,maxRetries:3}));
  const org={id:randomUUID(),settings:{name:'测试'},enabled:true,data_slot:'data'};
  const data=path.join(root,'data'),work=path.join(root,'snapshot-transfer');
  const runtime={phase:()=>runtime.running?'running':'stopped',running:true,
    start(){this.running=true;},stop(){this.running=false;},folder:()=>root,dataFolder:()=>data};
  const service=await organizationTransfers({
    key:randomBytes(32),runtime,organization:()=>org,organizations:()=>[org],
    verifyPassword:p=>assert.equal(p,'test'),serial:(_,fn)=>fn(),jsonBody:req=>req.data,record(){},
    activate(_,slot){org.data_slot=slot;return {restored:true};},
  });
  let job;
  async function send(action,data={},index=0,token='session'){
    const url=new URL('http://localhost/api/organizations/'+org.id+'/transfers/'+action+'?index='+index);
    const req=Object.assign(Readable.from(Buffer.isBuffer(data)?[data]:[]),{method:'POST',headers:{'x-snapshot-job':job},data});
    let result;
    const res={writeHead(status){assert.equal(status,200);},end(body){result=Buffer.isBuffer(body)?body:JSON.parse(body);}};
    assert.equal(await service.route(req,res,url,token),true);
    if(result.job)job=result.job;
    return result;
  }
  await mkdir(path.join(data,'postgres','empty'),{recursive:true});
  await mkdir(path.join(data,'objects'));
  await writeFile(path.join(data,'postgres','PG_VERSION'),'17');
  await writeFile(path.join(data,'postgres','zero'),'');
  await writeFile(path.join(data,'not-exported'),'private');
  return {send,runtime,root,org,data,work};
}

test('live capture, signature, corrupt upload, idempotent retry, resume, verification and exact restore',async t=>{
  const {send,org,data,work,root,runtime}=await fixture(t);
  const file=Buffer.alloc(4194307,79);
  for(const name of ['a','b'])await writeFile(path.join(data,'objects',name),file);
  await send('export',{password:'test'});
  assert.ok(runtime.running);
  await unlink(path.join(data,'objects','a'));
  await writeFile(path.join(data,'objects','new'),'later');
  await assert.rejects(send('step',{},0,'other'),{status:410});
  const {snapshot}=await send('step');
  const {blocks,files}=snapshot.manifest;
  assert.equal(files.length,4);
  assert.equal(blocks.length,5);
  const payload=[];
  for(let i=0;i<blocks.length;i++)payload.push(await send('read',{},i));
  await send('finish');
  await assert.rejects(stat(work),{code:'ENOENT'});
  const begin=()=>send('import',{password:'test',snapshot});
  await assert.rejects(begin(),{status:409});
  runtime.stop();org.enabled=false;
  for(const patch of [{version:1},{organization:randomUUID()},{size:1},{directories:['../bad']}]){
    const invalid=structuredClone(snapshot);
    Object.assign(invalid.manifest,patch);
    await assert.rejects(send('import',{password:'test',snapshot:invalid}),{status:400});
  }
  await begin();
  await assert.rejects(send('write',Buffer.from('18')),{status:400});
  const first=await send('write',payload[0]);
  assert.equal((await begin()).index,first.index);
  assert.equal((await send('write',payload[0])).index,first.index);
  await send('cancel');
  assert.equal(org.data_slot,'data');
  await assert.rejects(stat(work),{code:'ENOENT'});
  for(const corrupt of [true,false]){
    await begin();
    let state=await send('step'),sent=0;
    while(state.need){sent++;state=await send('write',payload[state.index],state.index);}
    assert.equal(sent,3);
    await assert.rejects(send('finish'),{status:409});
    if(corrupt){
      await writeFile(path.join(work,'postgres','PG_VERSION'),'00');
      await assert.rejects(send('step'),{status:409});
      assert.equal(org.data_slot,'data');
      await send('cancel');
    }else{
      assert.ok((await send('step')).ready);
      assert.ok((await send('finish')).restored);
    }
  }
  const restored=path.join(root,org.data_slot);
  for(const name of ['a','b'])assert.deepEqual(await readFile(path.join(restored,'objects',name)),file);
  assert.ok((await stat(path.join(restored,'postgres','empty'))).isDirectory());
  assert.equal((await stat(path.join(restored,'postgres','zero'))).size,0);
  await assert.rejects(stat(path.join(restored,'objects','new')),{code:'ENOENT'});
  assert.equal(await readFile(path.join(data,'objects','new'),'utf8'),'later');
});

test('invalid database restarts the organization and frees its transfer slot',async t=>{
  const {send,runtime,data}=await fixture(t);
  await unlink(path.join(data,'postgres','PG_VERSION'));
  await assert.rejects(send('export',{password:'test'}),{status:409});
  assert.ok(runtime.running);
  assert.equal((await send('status')).active,false);
});

test('growing a database file does not shift unrelated groups or attachments',()=>{
  const plan=size=>snapshotPlan([{path:'postgres/base/1/1',size},{path:'postgres/base/1/130',size:3},{path:'objects/a',size:1}]);
  assert.deepEqual(plan(1).slice(1),plan(12345).slice(1));
  assert.throws(()=>snapshotPlan([{path:'objects/../secrets',size:4}]));
});

// Minimal in-memory File System Access handles for the browser repository.
function directory(name){
  const entries=new Map();
  function get(key,create,init){
    if(!entries.has(key)){
      if(!create)throw new DOMException('missing','NotFoundError');
      entries.set(key,init());
    }
    return entries.get(key);
  }
  return {name,kind:'directory',keys:()=>entries.keys(),entries:()=>entries.entries(),
    getDirectoryHandle:(key,{create}={})=>get(key,create,()=>directory(key)),
    getFileHandle:(key,{create}={})=>get(key,create,()=>{
      let file=new Blob([]);
      return {getFile:()=>file,createWritable:()=>({write:content=>{file=new Blob([content]);},close(){}})};
    }),
  };
}

test('only complete snapshots appear, blocks are encrypted, reusable and repairable',async()=>{
  const parent=directory('disk'),org={id:randomUUID(),name:'测试'},password='backup password';
  const repo=await unlockDirectory(parent,org,password,true);
  const root=parent.getDirectoryHandle('org-os-'+org.id);
  const data=Buffer.from('attachment'),hash=createHash('sha256').update(data).digest('hex');
  const block={hash,size:data.length};
  assert.equal(await repo.reuse(block),false);
  await repo.save(block,data);
  assert.deepEqual(await listSnapshots(root,org),[]);
  const manifest={version:2,id:randomUUID(),organization:org.id,format:'org-os/snapshot',
    createdAt:new Date().toISOString(),blocks:[block],files:[],size:data.length};
  await repo.publish({manifest});
  await assert.rejects(unlockDirectory(root,org,'incorrect secret',false),/口令/);
  const reopened=await unlockDirectory(root,org,password,true);
  assert.equal(await reopened.reuse(block),true);
  await reopened.publish({manifest:{...manifest,id:randomUUID()}});
  assert.equal((await listSnapshots(root,org)).length,2);
  const handle=root.getDirectoryHandle('blocks').getDirectoryHandle(hash.slice(0,2)).getFileHandle(hash);
  const encrypted=Buffer.from(await handle.getFile().arrayBuffer());
  assert.ok(!encrypted.includes(data));
  encrypted[0]^=1;
  handle.createWritable().write(encrypted);
  assert.equal(await reopened.reuse(block),false);
  await assert.rejects(reopened.load(block),/损坏/);
  await reopened.save(block,data);
  assert.deepEqual(Buffer.from(await reopened.load(block)),data);
  const bad=root.getDirectoryHandle('snapshots').getDirectoryHandle(manifest.id);
  bad.getFileHandle('metadata.json').createWritable().write('{');
  const invalid=[];
  assert.equal((await listSnapshots(root,org,id=>invalid.push(id))).length,1);
  assert.deepEqual(invalid,[manifest.id]);
});
