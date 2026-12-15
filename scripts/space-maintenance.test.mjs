import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,stat,symlink,unlink,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {cleanTemporaryFiles,inventory,discard} from './space-maintenance.mjs';

test('cleans only expired generated files and abandoned marked deployments',async t=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'org-maintenance-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const day=86400000;
 const put=async(...parts)=>{
  const target=path.join(root,...parts);
  await mkdir(path.dirname(target),{recursive:true});
  await writeFile(target,'test');
  return target;
 };
 const marked=async(name,pid)=>{
  const file=await put(name,'.org-os-test.json');
  await writeFile(file,JSON.stringify({kind:'deployment-e2e',name,pid}));
  return path.dirname(file);
 };
 const inactive=2147483647;
 const state=await marked('deployment-test-Abc123',inactive);
 const busy=await marked('deployment-test-Active',process.pid);
 const abandoned=await marked('deployment-test-Stale1',inactive);
 const unknown=await put('deployment-test-Old123','unmarked');
 const tmp=await put('deployment-release.json.0123456789abcdef.tmp');
 const org=['deployment-test-Abc123','organizations','00000000-0000-0000-0000-000000000001'];
 const settings=await put(...org,'settings.json');
 const orphan=await put(...org,'settings.json.0123456789abcdef.tmp');
 const other=await put(...org,'uploads','settings.json.0123456789abcdef.tmp');
 const now=Date.now();
 assert.equal(await cleanTemporaryFiles(root,state,now),0);
 assert.equal(await cleanTemporaryFiles(root,state,now+2*day),8);
 for(const path of [tmp,orphan])await assert.rejects(stat(path),{code:'ENOENT'});
 assert.ok(await stat(abandoned));
 await cleanTemporaryFiles(root,state,now+8*day);
 await assert.rejects(stat(abandoned),{code:'ENOENT'});
 for(const path of [state,settings,busy,unknown,other])assert.ok(await stat(path));
 const link=path.join(busy,'linked');
 await symlink(state,link,process.platform==='win32'?'junction':'dir');
 assert.equal(await inventory(root,'deployment-test-Active'),undefined);
 await unlink(link);
 const unit=await inventory(root,'deployment-test-Old123');
 await writeFile(unknown,'changed since inspection');
 assert.equal(await discard(unit),0);
 assert.ok(await stat(unknown));
});
