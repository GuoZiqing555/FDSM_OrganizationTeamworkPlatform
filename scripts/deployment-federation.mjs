import {createHash,createHmac,randomBytes,timingSafeEqual} from 'node:crypto';

export const federationPath='/api/federation/v1';
const timestampWindow=60_000;
const requestLimit=850_000;
const responseLimit=8*1024**2;
const hex=(value,length)=>typeof value==='string'&&value.length===length&&/^[a-f0-9]+$/.test(value);
const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
const signed=(secret,from,to,time,nonce,body)=>createHmac('sha256',Buffer.from(secret,'hex'))
  .update(['org-os-federation/1',from,to,time,nonce,sha256(body)].join('\n')).digest('hex');

async function readBytes(stream,limit){
  const chunks=[];
  let size=0;
  for await(const chunk of stream){
    size+=chunk.length;
    if(size>limit)throw Object.assign(new Error('服务器间请求过大'),{status:413});
    chunks.push(chunk);
  }
  return Buffer.concat(chunks,size);
}

export function deploymentFederation({id,query,one,run,seal,unseal,fail,uuid,record}){
  const find=peerId=>uuid(peerId)?one('SELECT * FROM federation_peers WHERE id=?',peerId):null;
  const overview=()=>query('SELECT id,name,origin FROM federation_peers ORDER BY name,id');
  const peerSecret=peer=>unseal('federation:'+peer.id,peer.secrets).secret;

  function configure(body){
    const peerId=body.id,name=typeof body.name==='string'?body.name.trim():'';
    if(!uuid(peerId)||peerId===id||!name||name.length>80||/[\x00-\x1f]/.test(name))fail(400,'请输入对端平台编号和名称');
    const previous=find(peerId);
    const secret=typeof body.secret==='string'&&body.secret.trim()?body.secret.trim().toLowerCase():previous&&peerSecret(previous);
    if(!hex(secret,64))fail(400,'两台服务器须使用同一个 64 位十六进制连接密钥');
    let url;
    try{url=new URL(body.origin);}catch{fail(400,'请输入对端服务器的入口地址');}
    if(url.username||url.password||url.pathname!=='/'||url.search||url.hash||
      !(url.protocol==='https:'||url.protocol==='http:'&&url.hostname==='127.0.0.1'&&url.port))
      fail(400,'请输入对端 HTTPS 根地址，本机联调可用 127.0.0.1 的网关端口');
    run('INSERT OR REPLACE INTO federation_peers(id,name,origin,secrets) VALUES(?,?,?,?)',peerId,name,url.origin,seal('federation:'+peerId,{secret}));
    record('federation_peer_configured',null,{peer:peerId,origin:url.origin});
    return {id:peerId,name,origin:url.origin};
  }

  function remove(peerId){
    if(!find(peerId))fail(404,'未找到此服务器连接');
    run('DELETE FROM federation_peers WHERE id=?',peerId);
    record('federation_peer_removed',null,{peer:peerId});
    return {removed:true};
  }

  async function call(peerId,request){
    const peer=find(peerId);
    if(!peer)fail(503,'未配置来源服务器的连接');
    const time=String(Date.now()),nonce=randomBytes(16).toString('hex'),body=JSON.stringify(request);
    if(Buffer.byteLength(body)>requestLimit)fail(413,'服务器间请求过大');
    let response,data;
    try{
      response=await fetch(peer.origin+federationPath,{method:'POST',redirect:'error',signal:AbortSignal.timeout(12000),
        headers:{'content-type':'application/json','x-org-platform':id,'x-org-time':time,'x-org-nonce':nonce,
          'x-org-signature':signed(peerSecret(peer),id,peer.id,time,nonce,body)},body});
      data=JSON.parse((await readBytes(response.body,responseLimit)).toString('utf8'));
    }catch{fail(503,'来源服务器暂时无法连接');}
    if(!response.ok)fail(response.status>=500?503:response.status,response.status>=500?'来源服务器暂时不可用':data.message||'服务器间共享请求失败');
    return data;
  }

  async function accept(req,handle){
    const peer=find(req.headers['x-org-platform']),time=req.headers['x-org-time'],
      nonce=req.headers['x-org-nonce'],signature=req.headers['x-org-signature'];
    const now=Date.now();
    if(!peer||typeof time!=='string'||!/^\d{13}$/.test(time)||Math.abs(now-Number(time))>timestampWindow||!hex(nonce,32)||!hex(signature,64))
      fail(403,'服务器连接未授权或已过期');
    const body=await readBytes(req,requestLimit);
    const expected=signed(peerSecret(peer),peer.id,id,time,nonce,body);
    if(!timingSafeEqual(Buffer.from(signature,'hex'),Buffer.from(expected,'hex')))
      fail(403,'服务器身份验证失败');
    run('DELETE FROM federation_nonces WHERE expires<?',now);
    if(!run('INSERT OR IGNORE INTO federation_nonces(peer,nonce,expires) VALUES(?,?,?)',peer.id,nonce,Number(time)+timestampWindow).changes)
      fail(409,'重复的服务器请求');
    let request;
    try{request=JSON.parse(body.toString('utf8'));}catch{fail(400,'共享请求格式无效');}
    if(!request||typeof request!=='object'||Array.isArray(request))fail(400,'共享请求格式无效');
    if(request.action==='ping')return {id,protocol:1};
    return handle(peer,request);
  }

  function issuer(link){
    let url;
    try{url=new URL(link);}catch{return null;}
    if(!['http:','https:'].includes(url.protocol)||url.username||url.password)return null;
    const issuerId=url.searchParams.get('platform');
    if(issuerId){
      if(!uuid(issuerId))fail(400,'分享链接中的平台编号无效');
      return issuerId===id?null:issuerId;
    }
    return overview().find(peer=>{
      if(peer.origin===url.origin)return true;
      const origin=new URL(peer.origin),suffix='.'+origin.hostname;
      return url.protocol==='https:'&&origin.protocol==='https:'&&url.port===origin.port&&
        url.hostname.endsWith(suffix)&&!url.hostname.slice(0,-suffix.length).includes('.');
    })?.id||null;
  }

  return {id,overview,configure,remove,call,accept,issuer};
}
