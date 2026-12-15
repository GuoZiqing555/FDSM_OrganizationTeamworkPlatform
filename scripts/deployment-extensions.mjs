import {randomBytes} from 'node:crypto';
import catalog from '../packages/notification-channels/config.cjs';
import contract from '../packages/notification-channels/extension.cjs';

// The definition is global. Credentials belong to a profile and never to an uploaded file.
export function extensionRegistry({db,one,query,run,seal,unseal,organizations,find,fail,record,transaction}){
 db.exec('CREATE TABLE IF NOT EXISTS notification_extensions (type TEXT PRIMARY KEY, payload TEXT NOT NULL)');
 const scope=type=>'notification-extension:'+type;
 const read=row=>row&&unseal(scope(row.type),row.payload);
 const get=type=>contract.isExtension(type)&&read(one('SELECT * FROM notification_extensions WHERE type=?',type));
 const list=()=>Object.fromEntries(query('SELECT * FROM notification_extensions ORDER BY rowid').map(row=>[row.type,read(row)]));
 const profiles=type=>query('SELECT id FROM notification_profiles WHERE type=?',type);
 function affected(type){
  return organizations().filter(org=>unseal(org.id,org.secrets).channel_refs?.[type]);
 }
 function configure(type,input,prior,version){
  const manifest=get(type);
  if(!manifest)fail(404,'插件已卸载，请刷新渠道库');
  if(version!==manifest.version)fail(409,'插件已更新，请刷新后核对设置');
  try{return {...contract.configureExtension(manifest,input,prior),binding_key:prior?.binding_key??randomBytes(32).toString('hex')};}
  catch(e){fail(400,e.message);}
 }
 function preview(file){
  let manifest;
  try{manifest=contract.parseExtension(file);}catch(e){fail(400,e.message);}
  const type='ext_'+manifest.id,old=get(type);
  if(old){
   if(manifest.version<=old.version)fail(409,'已安装版本 '+old.version+'，请上传版本号更高的插件');
   if(old.endpoint!==manifest.endpoint||old.auth.type!==manifest.auth.type||old.auth.field!==manifest.auth.field)
    fail(409,'接口地址或认证方式已改变，请使用新的插件 ID 并单独配置凭证');
  }else if(one('SELECT count(*) AS count FROM notification_extensions').count>=32)fail(400,'最多可安装 32 个通知插件');
  if(Object.values(catalog.channels).includes(manifest.name)||query('SELECT * FROM notification_extensions WHERE type<>?',type).some(row=>read(row).name===manifest.name))
   fail(409,'已安装同名插件，请换一个容易区分的名称');
  return {manifest,type,previous:old?.version??0,profiles:profiles(type).length,organizations:affected(type).map(o=>o.settings.name)};
 }
 async function install(body,runtime){
  const {type,manifest,previous}=preview(body.file);
  if(body.expected_version!==previous)fail(409,'插件已发生变化，请重新预览');
  const linked=affected(type);
  transaction(()=>{
   run('INSERT OR REPLACE INTO notification_extensions(type,payload) VALUES(?,?)',type,seal(scope(type),manifest));
   run('UPDATE notification_profiles SET version=version+1 WHERE type=?',type);
   for(const org of linked)run('UPDATE organizations SET revision=revision+1 WHERE id=?',org.id);
  });
  const pending=[];
  for(const org of linked){
   try{await runtime.apply(find(org.id));}catch{pending.push(org.settings.name);}
  }
  record('notification_extension_installed',null,{type,version:manifest.version,previous,count:linked.length,pending});
  return {type,version:manifest.version,pending};
 }
 function uninstall(type,version){
  const current=get(type);
  if(!current)fail(404,'插件已卸载');
  if(current.version!==version)fail(409,'插件已更新，请刷新后重试');
  if(profiles(type).length)fail(409,'请先删除全站渠道库中使用此插件的渠道');
  run('DELETE FROM notification_extensions WHERE type=?',type);
  record('notification_extension_removed',null,{type,version});
  return {deleted:true};
 }
 return {list,get,configure,preview,install,uninstall};
}
