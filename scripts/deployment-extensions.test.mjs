import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {channelRegistry} from './deployment-channels.mjs';
import contract from '../packages/notification-channels/extension.cjs';

const sample=id=>readFileSync(new URL('../packages/notification-channels/examples/'+id+'.json',import.meta.url),'utf8');
const file=sample('pushover'),push=contract.parseExtension(file);
const withChanges=overrides=>JSON.stringify({...push,...overrides});

test('the downloadable guide includes an installable plugin example',()=>{
 const guide=readFileSync(new URL('./guide-assets/notification-extensions.md',import.meta.url),'utf8');
 const example=guide.split('```json')[1].split('```')[0];
 assert.equal(contract.parseExtension(example).id,'campus');
});

test('only accepts bounded JSON with a fixed HTTPS target and recognised placeholders',()=>{
 for(const text of ['oops','[]',file+' '.repeat(32768),withChanges({script:'alert(1)'}),withChanges({id:'email_test'}),
  withChanges({auth:{type:'header',field:'Host'}}),withChanges({auth:{type:'header',field:'X-Forwarded-Host'}}),
  withChanges({auth:{type:'body',field:'user'}}),withChanges({auth:{type:'bearer',secret:'hidden'}}),
  withChanges({notification:{user:'{{recipient}}',text:'{{code}}'}}),withChanges({verification:{text:'{{code}}'}}),
  withChanges({notification:{...push.notification,['__proto__']:'test'}}),
  withChanges({notification:{...push.notification,invalid:[[[[[[[1]]]]]]]}}),
  withChanges({verification:{...push.verification,data:Array(120).fill(true)}}),
  ...['http://example.org','https://localhost','https://foo.internal','https://[::1]','https://127.1','https://0x7f000001',
    'https://example.org:8443','https://u:p@example.org','https://example.org?a=1','https://example.org/{{recipient}}']
   .map(endpoint=>withChanges({endpoint}))])assert.throws(()=>contract.parseExtension(text),text.slice(0,60));
});
test('examples and bearer/header variants substitute values without interpreting them as JSON or nested placeholders',()=>{
 const values={id:'id',title:'"\\n{{recipient}}',kind:'reminder',url:'https://work.example.org/notifications',recipient:'device'};
 const bark=contract.parseExtension(sample('bark'));
 const req=contract.requestParts({manifest:bark},values);
 assert.deepEqual(JSON.parse(req.body),{title:values.title,device_key:'device',url:values.url,body:bark.notification.body});
 assert.equal(req.headers.Authorization,undefined);
 for(const auth of [{type:'header',field:'X-Token'},{type:'bearer'},push.auth]){
  const manifest=contract.parseExtension(withChanges({auth,notification:{items:[{user:'{{recipient}}',body:'{{title}}'}]}}));
  const {headers,body}=contract.requestParts({manifest,secret:'test-token'},values);
  assert.equal(JSON.parse(body).items[0].body,values.title);
  if(auth.type==='header')assert.equal(headers['X-Token'],'test-token');
  if(auth.type==='bearer')assert.equal(headers.Authorization,'Bearer test-token');
  assert.equal(body.includes('test-token'),auth.type==='body');
 }
});
test('global install, shared profiles, revision guards, upgrade and reference-safe removal',async t=>{
 const db=new DatabaseSync(':memory:');
 t.after(()=>db.close());
 db.exec('CREATE TABLE organizations(id TEXT PRIMARY KEY,revision INTEGER NOT NULL,secrets TEXT NOT NULL)');
 const one=(s,...p)=>db.prepare(s).get(...p),query=(s,...p)=>db.prepare(s).all(...p),run=(s,...p)=>db.prepare(s).run(...p);
 const seal=(key,value)=>JSON.stringify([key,value]);
 const unseal=(key,data)=>{const [expected,value]=JSON.parse(data);assert.equal(key,expected);return value;};
 const organizations=()=>query('SELECT * FROM organizations').map(row=>({...row,settings:{name:row.id}}));
 const find=id=>organizations().find(org=>org.id===id);
 const records=[],applied=[];
 const open=()=>channelRegistry({db,one,query,run,seal,unseal,organizations,find,publicOrigin:()=>'https://work.example.org',
  baseDomain:()=>'',record:(...args)=>records.push(args),fail:(code,message)=>{throw Error(code+' '+message);}});
 for(const id of ['one','two'])run('INSERT INTO organizations VALUES(?,1,?)',id,seal(id,{shared_service:''}));
 const registry=open(),ext=registry.extensions,type='ext_pushover';
 const runtime={apply:async org=>applied.push(registry.resolve(org).notifications)};
 assert.equal(ext.preview(file).previous,0);
 assert.deepEqual(ext.list(),{});
 await assert.rejects(ext.install({file,expected_version:1},runtime),/变化/);
 await ext.install({file,expected_version:0},runtime);
 assert.equal(open().list().channels[type],'Pushover');
 assert.throws(()=>ext.preview(file),/更高/);
 assert.throws(()=>ext.preview(withChanges({id:'other'})),/同名/);
 assert.throws(()=>ext.preview(withChanges({version:2,endpoint:'https://other.example.org'})),/接口地址/);
 assert.throws(()=>ext.preview(withChanges({version:2,auth:{type:'none'}})),/认证/);
 const profile={type,extension_version:1,name:'活动提醒',config:{secret:'do-not-expose-this'}};
 await assert.rejects(registry.change('POST',null,{...profile,config:{}},runtime),/凭证/);
 const created=await registry.change('POST',null,profile,runtime);
 for(const org of organizations())await registry.assign(org,{revision:1,selections:[created],events:['reminder']},runtime);
 const first=applied[0].channels[type],second=applied[1].channels[type];
 assert.equal(first.profile_id,created.id);
 assert.equal(first.secret,profile.config.secret);
 assert.notEqual(first.binding_key,second.binding_key);
 assert.equal(first.binding_key.length,64);
 assert.deepEqual(applied[0].routes.default,[type]);
 assert.deepEqual(applied[0].routes.by_kind.assignment,[]);
 const info=registry.information(find('one'),true);
 assert.equal(info.refs[type],created.id);
 assert.equal(info.extensions[type].notification,undefined);
 assert.equal(registry.list().profiles[0].config.has_secret,true);
 for(const item of [registry.list(),info,records,organizations()])assert.doesNotMatch(JSON.stringify(item),/do-not-expose-this|binding_key/);
 assert.throws(()=>ext.uninstall(type,1),/删除/);
 const update=withChanges({version:2,notification:{...push.notification,message:'新版提醒'}});
 assert.deepEqual(ext.preview(update).organizations,['one','two']);
 const result=await ext.install({file:update,expected_version:1},{apply:async org=>{
  if(org.id==='two')throw Error('offline');
  await runtime.apply(org);
 }});
 assert.deepEqual(result.pending,['two']);
 assert.equal(applied.at(-1).channels[type].manifest.version,2);
 assert.equal(registry.list().profiles[0].version,2);
 await assert.rejects(registry.change('PATCH',created.id,{...profile,version:1},runtime),/已更新/);
 await assert.rejects(registry.change('POST',null,{...profile,name:'旧表单'},runtime),/已更新/);
 await registry.change('PATCH',created.id,{...profile,version:2,extension_version:2,config:{guide:'新说明'}},runtime);
 const latest=open().resolve(find('one')).notifications.channels[type];
 assert.equal(latest.secret,first.secret);
 assert.equal(latest.binding_key,first.binding_key);
 assert.equal(latest.guide,'新说明');
 await assert.rejects(registry.change('DELETE',created.id,{version:3},runtime),/取消选用/);
 for(const org of organizations())await registry.assign(org,{revision:org.revision,selections:[],events:[]},runtime);
 await registry.change('DELETE',created.id,{version:3},runtime);
 assert.throws(()=>ext.uninstall(type,1),/已更新/);
 ext.uninstall(type,2);
 assert.deepEqual(open().list().extensions,{});
});
