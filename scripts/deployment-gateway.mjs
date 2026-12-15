import {request} from 'node:http';
import {pipeline} from 'node:stream/promises';

const hopByHop=['connection','keep-alive','proxy-authenticate','proxy-authorization','te','trailer','transfer-encoding','upgrade'];
const apiHeaders=['authorization','content-type','content-length','accept','idempotency-key','range','if-none-match'];
const apiResponse=['content-type','content-length','content-disposition','cache-control','location','content-range','accept-ranges','etag','vary','x-content-type-options','x-organization-changes'];

export function gatewayError(res,status,message){
  if(res.destroyed||res.writableEnded)return;
  if(res.headersSent){res.destroy();return;}
  res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'});
  res.end(JSON.stringify({message}));
}

export function organizationHostname(value){
  if(typeof value!=='string')return null;
  const name=value.toLowerCase();
  return name.length<=253&&/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(name)?name:null;
}

export function hostnameFromHost(authority){
  return organizationHostname(authority?.replace(/:\d{1,5}$/,'').replace(/\.$/,''));
}

export function forward(req,res,address,url,api){
  const excluded=new Set([...hopByHop,...String(req.headers.connection||'').toLowerCase().split(',').map(value=>value.trim())]);
  const headers=Object.fromEntries(Object.entries(req.headers).filter(([key])=>api?apiHeaders.includes(key):
    !excluded.has(key)&&!key.startsWith('x-forwarded-')&&key!=='forwarded'&&key!=='authorization'&&key!=='cookie'));
  if(!api){
    headers['x-forwarded-host']=req.headers.host;
    headers['x-forwarded-proto']=req.headers['x-forwarded-proto']==='https'?'https':'http';
  }
  const outgoing=request(new URL(address),{path:url,method:req.method,headers},upstream=>{
    const responseHeaders=Object.fromEntries(Object.entries(upstream.headers).filter(([name])=>api?apiResponse.includes(name):!hopByHop.includes(name)));
    const cacheable=req.method==='GET'&&[200,304].includes(upstream.statusCode)&&
      /^\/api\/(?:media\/[a-f0-9-]{36}\/thumbnail|organization\/(?:login-image|logo))(?:\?|$)/i.test(url);
    if(api&&!cacheable)responseHeaders['cache-control']='no-store';
    res.writeHead(upstream.statusCode||502,responseHeaders);
    void pipeline(upstream,res).catch(()=>res.destroy());
  });
  outgoing.on('error',()=>gatewayError(res,502,'组织服务暂时不可用'));
  res.on('close',()=>outgoing.destroy());
  req.on('error',()=>outgoing.destroy());
  req.pipe(outgoing);
}

export function tenantGateway(runtime,lookup){
  return async(req,res)=>{
    try{
      if(!req.url?.startsWith('/')||req.url.startsWith('//')||req.url.includes('\\'))return gatewayError(res,400,'请求地址无效');
      const url=new URL(req.url,'http://gateway.invalid');
      const parts=url.pathname.split('/').filter(Boolean).map(part=>decodeURIComponent(part));
      if(parts.some(part=>part.includes('/')||part.includes('\\')||/[\x00-\x1f]/.test(part)))
        return gatewayError(res,400,'请求地址无效');
      const target=lookup(req,url,parts);
      const org=target?.org??target;
      if(!org)return gatewayError(res,404,'此域名未绑定组织');
      if(!org.enabled||runtime.phase(org)!=='running')return gatewayError(res,503,'组织服务暂未启用');
      const scoped=target?.prefix?parts.slice(1):parts;
      const api=scoped[0]?.toLowerCase()==='api';
      if(api&&scoped[1]?.toLowerCase()==='internal')return gatewayError(res,404,'接口不存在');
      const address=api?runtime.apiAddress(org):await runtime.frontendAddress();
      if(res.destroyed)return;
      const pathname=target?.prefix?(url.pathname.slice(target.prefix.length)||'/'):url.pathname;
      forward(req,res,address,pathname+url.search,api);
    }catch(error){gatewayError(res,error instanceof URIError?400:503,'暂时无法访问组织站点');}
  };
}
