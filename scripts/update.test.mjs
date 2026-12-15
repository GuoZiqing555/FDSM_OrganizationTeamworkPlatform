import assert from 'node:assert/strict';
import {test} from 'node:test';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import JSZip from 'jszip';
import {assetName,downloadGithub,githubSource,saveArchive} from './deployment-updates.mjs';

async function scratch(t){
  const dir=await mkdtemp(path.join(tmpdir(),'org-archive-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  return dir;
}
const repository='example/org-os',ref='release/stable';
const archive=Buffer.from('compiled zip');
const asset={id:24,name:assetName,state:'uploaded',size:archive.length,digest:'sha256:'+createHash('sha256').update(archive).digest('hex')};
test('GitHub defaults to latest and respects pinned repositories',()=>{
  assert.deepEqual(githubSource({repository},repository),{repository,ref:'latest'});
  for(const name of ['https://example.org/archive','invalid','org/../repo','../repo','repo/.','org/repo?id=3'])
    assert.throws(()=>githubSource({repository:name,ref}));
  assert.throws(()=>githubSource({repository,ref:'../main'}));
  assert.throws(()=>githubSource({repository,ref},'different/project'));
});
test('downloads only the matching release asset, without sending credentials on redirects',async t=>{
  const file=path.join(await scratch(t),'archive.zip');
  const seen=[];
  const result=await downloadGithub({repository,ref},file,{pinned:repository,token:'test-only',
    request:async(url,options)=>{
      seen.push(String(url));
      if(seen.length<3){
        assert.equal(options.headers.Authorization,'Bearer test-only');
        assert.equal(options.redirect,'manual');
      }
      if(seen.length===1)return Response.json({tag_name:ref,assets:[asset]});
      if(seen.length===2){
        assert.equal(options.headers.Accept,'application/octet-stream');
        return Response.redirect('https://release-assets.githubusercontent.com/test',302);
      }
      assert.equal(options.headers?.Authorization,undefined);
      assert.equal(options.redirect,'error');
      return new Response(archive);
    }});
  assert.deepEqual(seen,[
    'https://api.github.com/repos/example/org-os/releases/tags/release%2Fstable',
    'https://api.github.com/repos/example/org-os/releases/assets/24',
    'https://release-assets.githubusercontent.com/test',
  ]);
  assert.equal(result.tag,ref);
  assert.deepEqual(await readFile(file),archive);
  assert.equal('sha256:'+result.checksum,asset.digest);
});
test('missing binaries, checksum mismatch, redirects and incomplete uploads fail closed',async t=>{
  const file=path.join(await scratch(t),'archive.zip');
  const mock=(assets,download)=>downloadGithub({repository},file,{request:async url=>url.endsWith('/releases/latest')
    ?Response.json({tag_name:'v2',assets}):download});
  await assert.rejects(mock([]),/预编译/);
  await assert.rejects(mock([asset],Response.redirect('https://invalid.example.org/',302)),/下载地址/);
  await assert.rejects(saveArchive([],file),/为空/);
  await assert.rejects(readFile(file),{code:'ENOENT'});
  await assert.rejects(mock([{...asset,digest:'tampered'}],new Response(archive)),/校验码/);
});
test('the extractor refuses ambiguous, unsafe or incomplete trees before writing',async t=>{
  const dir=await scratch(t);
  const archive=path.join(dir,'input.zip');
  for(const [name,opts,reason] of [
    ['apps/../unsafe',{},'目录路径'],['.env',{},'环境配置'],['apps/.data/data',{},'运行数据'],
    ['apps/node_modules/pkg',{},'依赖'],['apps/link',{unixPermissions:0o120777},'链接'],
    ['PACKAGE.JSON',{},'重名'],['apps/only.ts',{},'必要源码'],
  ]){
    const zip=new JSZip();
    zip.file('repo/package.json','{}');
    zip.file('repo/'+name,'any',{createFolders:false,...opts});
    await writeFile(archive,await zip.generateAsync({type:'nodebuffer',platform:'UNIX'}));
    const result=spawnSync(process.platform==='win32'?'python':'python3',
      ['-I','-X','utf8','scripts/unpack-update.py',archive,path.join(dir,'out')],{encoding:'utf8'});
    assert.notEqual(result.status,0);
    assert.match(result.stderr,new RegExp(reason));
  }
});
