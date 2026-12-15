import {createHash} from 'node:crypto';
import wire from '../packages/notification-channels/wechat-wire.cjs';

export const wechatScope=id=>createHash('sha256').update(id).digest('hex').slice(0,12);
const validUser=id=>/^[\w-]{3,128}$/.test(id);
export const sharedCallback=/^\/api\/wechat\/shared\/(wx[0-9a-f]{16})$/;

export function sharedWechat({db,one,query,run,seal,unseal,organizations,find,internal,fail,service}){
 db.exec(`
  CREATE TABLE IF NOT EXISTS wechat_events(id INTEGER PRIMARY KEY AUTOINCREMENT,org TEXT NOT NULL,app TEXT NOT NULL,
    subject TEXT NOT NULL,created INTEGER NOT NULL,available INTEGER NOT NULL DEFAULT 0,payload TEXT NOT NULL,UNIQUE(org,subject));
  CREATE TABLE IF NOT EXISTS wechat_seen(subject TEXT PRIMARY KEY,occurred INTEGER NOT NULL,signature TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS wechat_pending ON wechat_events(org,id);`);
 const read=org=>unseal(org.id,org.secrets);
 const active=new Set();
 async function flush(id){
  if(active.has(id))return;
  active.add(id);
  try{
   for(let count=0;count<50;count++){
    const row=one('SELECT * FROM wechat_events WHERE org=? AND available<=? ORDER BY id LIMIT 1',id,Date.now());
    if(!row)return;
    const org=find(id),stored=org&&read(org);
    if(stored?.shared_service===row.app){
     if(!org.enabled||!stored.notifications.channels.wechat_service.enabled)return;
     const data=unseal(id+':wx-event',row.payload);
     const reply=await internal(org,data);
     // A receipt can arrive before the sending worker has committed its message ID.
     if(data.type==='receipt'&&!reply.matched&&Date.now()-row.created<10000){
      run('UPDATE wechat_events SET available=? WHERE id=?',row.created+10000,row.id);
      continue;
     }
    }
    run('DELETE FROM wechat_events WHERE id=?',row.id);
   }
  }catch{/* Offline organizations pick up their queue after restart. */}
  finally{active.delete(id);}
 }
 const retry=setInterval(()=>{
  run('DELETE FROM wechat_seen WHERE occurred<?',Math.floor(Date.now()/1000)-86400);
  for(const {org} of query('SELECT DISTINCT org FROM wechat_events'))void flush(org);
 },10000);
 retry.unref();
 async function callback(req,res,app){
  const channel=service(app);
  if(!channel||!['GET','POST'].includes(req.method))fail(404,'回调地址无效');
  const params=Object.fromEntries(new URL(req.url,'http://localhost').searchParams);
  res.setHeader('cache-control','no-store');
  res.setHeader('content-type','text/plain; charset=utf-8');
  if(req.method==='GET')return res.end(wire.verifyWechatUrl(channel,params));
  let size=0;
  const chunks=[];
  for await(const chunk of req){
   if((size+=chunk.length)>65536)fail(413,'消息太大');
   chunks.push(chunk);
  }
  const xml=wire.decryptEvent(channel,params,wire.xmlValue(Buffer.concat(chunks).toString(),'Encrypt'));
  const value=tag=>wire.xmlValue(xml,tag);
  const openId=value('FromUserName'),officialId=value('ToUserName'),type=value('Event').toLowerCase(),message=value('MsgType').toLowerCase();
  if(!validUser(openId))return res.end('success');
  const targets=organizations().filter(o=>read(o).shared_service===app);
  const event={action:'wechat-shared-event',app};
  if(message==='event'){
   const messageId=value('MsgID')||value('MsgId');
   const update=['subscribe','unsubscribe'].includes(type)?{type,openId}:
    type==='templatesendjobfinish'&&/^\d{1,30}$/.test(messageId)?{type:'receipt',messageId,delivered:value('Status').toLowerCase()==='success'}:null;
   if(update){
    const key=update.type==='receipt'?'m:'+messageId:'u:'+openId;
    const subject=createHash('sha256').update(app+'/'+key).digest('hex');
    const occurred=Number(value('CreateTime')||params.timestamp);
    if(!Number.isSafeInteger(occurred)||occurred<=0||occurred>Date.now()/1000+300)return res.end('success');
    db.exec('BEGIN IMMEDIATE');
    try{
     const changed=run(`INSERT INTO wechat_seen VALUES(?,?,?) ON CONFLICT(subject) DO UPDATE
       SET occurred=excluded.occurred,signature=excluded.signature
       WHERE wechat_seen.occurred<=excluded.occurred AND wechat_seen.signature<>excluded.signature`,subject,occurred,params.msg_signature);
     // Keep only the latest follow state per account, including while a tenant is stopped.
     if(changed.changes)for(const org of targets)
      run('INSERT OR REPLACE INTO wechat_events(org,app,subject,created,payload) VALUES(?,?,?,?,?)',
       org.id,app,subject,Date.now(),seal(org.id+':wx-event',{...event,...update}));
     db.exec('COMMIT');
    }catch(problem){db.exec('ROLLBACK');throw problem;}
    for(const org of targets)void flush(org.id);
   }
  }
  const scene=message==='text'?/^绑定\s+(orgb_[a-f0-9]{40})$/.exec(value('Content'))?.[1]:
   message==='event'&&['scan','subscribe'].includes(type)?value('EventKey').replace(/^qrscene_/,''):'';
  if(!validUser(officialId)||!/^orgb_[a-f0-9]{40}$/.test(scene))return res.end('success');
  const org=targets.find(o=>scene.startsWith('orgb_'+wechatScope(o.id)));
  if(!org||!read(org).notifications.channels.wechat_service.enabled)return res.end('success');
  const result=await internal(org,{...event,type:'pair',scene,openId,officialId});
  if(result.reply&&result.reply!=='success')res.setHeader('content-type','application/xml; charset=utf-8');
  res.end(result.reply||'success');
 }
 return callback;
}
