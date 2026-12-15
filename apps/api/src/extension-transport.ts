import {BlockList,isIP} from 'node:net';
import {lookup} from 'node:dns/promises';
import {request} from 'node:https';
import type {ExtensionConfig,ExtensionType} from '../../../packages/notification-channels/types';

type Message={id:string;recipient:string}&({code:string}|{title:string;kind:string;url:string});
const contract=require('../../../packages/notification-channels/extension.cjs') as {
 isExtension(type:string):type is ExtensionType;
 requestParts(config:ExtensionConfig,values:Message):{headers:Record<string,string>;body:string};
};
export const isExtension=contract.isExtension;

export class ExtensionError extends Error{
 constructor(readonly code:string,readonly uncertain=false){super('通知插件投递失败');}
}

// Accept globally routable destinations only. Pin the selected address for the TLS connection.
const blocked=new BlockList();
for(const [address,bits] of [
 ['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['168.63.129.16',32],['169.254.0.0',16],['172.16.0.0',12],
 ['192.0.0.0',24],['192.0.2.0',24],['192.88.99.0',24],['192.168.0.0',16],['198.18.0.0',15],['198.51.100.0',24],
 ['203.0.113.0',24],['224.0.0.0',3],
] as const)blocked.addSubnet(address,bits,'ipv4');
const globalV6=new BlockList();
globalV6.addSubnet('2000::',3,'ipv6');
for(const [address,bits] of [['2001::',23],['2001:db8::',32],['2002::',16],['3fff::',20]] as const)
 blocked.addSubnet(address,bits,'ipv6');

export function publicAddress(address:string){
 const version=isIP(address);
 if(version===4)return !blocked.check(address,'ipv4');
 return version===6&&globalV6.check(address,'ipv6')&&!blocked.check(address,'ipv6');
}

async function resolveAddress(host:string){
 let timer:ReturnType<typeof setTimeout>|undefined;
 try{
  const addresses=await Promise.race([
   lookup(host,{all:true}),
   new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new Error()),4000);}),
  ]);
  if(!addresses.length||addresses.some(row=>!publicAddress(row.address)))throw new ExtensionError('extension_address');
  return addresses.find(row=>row.family===4)??addresses[0];
 }catch(error){
  throw error instanceof ExtensionError?error:new ExtensionError('extension_dns');
 }finally{clearTimeout(timer);}
}

export async function sendExtension(config:ExtensionConfig,values:Message){
 const {manifest}=config;
 const url=new URL(manifest.endpoint);
 const {headers,body}=contract.requestParts(config,values);
 if(Buffer.byteLength(body)>65536)throw new ExtensionError('extension_request_limit');
 const {address}=await resolveAddress(url.hostname);
 await new Promise<void>((resolve,reject)=>{
  // No redirects, ambient credentials, proxy configuration or cross-request connection pool.
  const req=request({hostname:address,servername:url.hostname,port:443,path:url.pathname,method:'POST',agent:false,
   headers:{...headers,Host:url.hostname,'Content-Length':Buffer.byteLength(body)},signal:AbortSignal.timeout(8000)},res=>{
   const status=res.statusCode??0;
   if(status<200||status>=300){
    res.destroy();
    reject(new ExtensionError('extension_http_'+status,status>=500||status===408));
    return;
   }
   const check=manifest.success;
   if(!check){res.destroy();resolve();return;}
   const chunks:Buffer[]=[];
   let size=0;
   res.on('data',(chunk:Buffer)=>{
    if((size+=chunk.length)>65536){reject(new ExtensionError('extension_response_limit',true));res.destroy();return;}
    chunks.push(chunk);
   });
   res.on('error',()=>reject(new ExtensionError('extension_response',true)));
   res.on('end',()=>{
    try{
     const data=JSON.parse(Buffer.concat(chunks).toString('utf8'));
     if(!data||!Object.hasOwn(data,check.field))throw new Error();
     if(data[check.field]!==check.equals)reject(new ExtensionError('extension_rejected'));
     else resolve();
    }catch{reject(new ExtensionError('extension_response',true));}
   });
  });
  req.on('error',()=>reject(new ExtensionError('extension_connection',true)));
  req.end(body);
 });
}
