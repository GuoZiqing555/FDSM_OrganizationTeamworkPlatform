'use strict';
const {createCipheriv,createDecipheriv,createHash,randomBytes,timingSafeEqual}=require('node:crypto');
const sha=(...parts)=>createHash('sha1').update(parts.sort().join('')).digest('hex');
function secureEqual(a,b){return a.length===b.length&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));}
function signedQuery(query){
 const {timestamp,nonce}=query;
 if(typeof timestamp!=='string'||!/^\d{10}$/.test(timestamp)||Math.abs(Date.now()/1000-Number(timestamp))>300||
   typeof nonce!=='string'||!/^[\w-]{1,80}$/.test(nonce))throw new Error('公众号签名无效');
 return {timestamp,nonce};
}
function verifyWechatUrl(account,query){
 const {timestamp,nonce}=signedQuery(query),echo=query.echostr;
 if(typeof echo!=='string'||!echo||echo.length>2048)throw new Error('公众号验证无效');
 if(typeof query.msg_signature==='string')return decryptEvent(account,query,echo);
 if(typeof query.signature!=='string'||!secureEqual(sha(account.token,timestamp,nonce),query.signature))
  throw new Error('公众号签名无效');
 return echo;
}
function xmlValue(xml,tag){
 const source=new RegExp('<'+tag+'>(?:<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>|([^<]*))</'+tag+'>','g');
 const matches=[...xml.matchAll(source)];
 return matches.length===1?(matches[0][1]??matches[0][2]).trim():'';
}
function cipherKey(account){return Buffer.from(account.encoding_aes_key+'=','base64');}
function decryptEvent(account,query,encrypted){
 const {timestamp,nonce}=signedQuery(query);
 if(typeof query.msg_signature!=='string'||!encrypted||!/^[A-Za-z0-9+/=]+$/.test(encrypted)||
   !secureEqual(sha(account.token,timestamp,nonce,encrypted),query.msg_signature))throw new Error('公众号签名无效');
 try{
  const key=cipherKey(account);
  const cipher=createDecipheriv('aes-256-cbc',key,key.subarray(0,16));
  cipher.setAutoPadding(false);
  const decoded=Buffer.concat([cipher.update(Buffer.from(encrypted,'base64')),cipher.final()]);
  const padding=decoded.at(-1)||0;
  if(padding<1||padding>32||decoded.length-padding<20||!decoded.subarray(-padding).every(byte=>byte===padding))throw new Error();
  const content=decoded.subarray(0,-padding),size=content.readUInt32BE(16);
  if(size>content.length-20||!secureEqual(content.subarray(20+size).toString('utf8'),account.app_id))throw new Error();
  return content.subarray(20,20+size).toString('utf8');
 }catch{throw new Error('公众号消息无法验证');}
}

function encryptWechatReply(account,xml){
 const size=Buffer.alloc(4);size.writeUInt32BE(Buffer.byteLength(xml));
 const plain=Buffer.concat([randomBytes(16),size,Buffer.from(xml),Buffer.from(account.app_id)]);
 const padding=32-(plain.length%32),key=cipherKey(account);
 const cipher=createCipheriv('aes-256-cbc',key,key.subarray(0,16));
 cipher.setAutoPadding(false);
 const encrypted=Buffer.concat([cipher.update(Buffer.concat([plain,Buffer.alloc(padding,padding)])),cipher.final()]).toString('base64');
 const timestamp=String(Math.floor(Date.now()/1000)),nonce=randomBytes(8).toString('hex');
 return `<xml><Encrypt><![CDATA[${encrypted}]]></Encrypt><MsgSignature><![CDATA[${sha(account.token,timestamp,nonce,encrypted)}]]></MsgSignature><TimeStamp>${timestamp}</TimeStamp><Nonce><![CDATA[${nonce}]]></Nonce></xml>`;
}


module.exports={verifyWechatUrl,decryptEvent,encryptWechatReply,xmlValue};
