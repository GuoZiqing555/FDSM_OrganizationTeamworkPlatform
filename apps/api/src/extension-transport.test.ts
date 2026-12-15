import {EventEmitter} from 'node:events';
import {randomBytes} from 'node:crypto';
import {beforeEach,expect,it,vi} from 'vitest';
import {publicAddress,sendExtension} from './extension-transport';
import {protectRecipient,readRecipient} from './extension-recipient';
import type {ExtensionConfig} from '../../../packages/notification-channels/types';

const {lookup,request}=vi.hoisted(()=>({lookup:vi.fn(),request:vi.fn()}));
vi.mock('node:https',()=>({request}));
vi.mock('node:dns/promises',()=>({lookup}));
const config:ExtensionConfig={
 manifest:require('../../../packages/notification-channels/examples/pushover.json'),
 enabled:true,guide:'',name:'Push',secret:'an-application-token',profile_id:'test-profile',binding_key:randomBytes(32).toString('hex'),
};
const values={id:'notice-1',code:'123456',recipient:'a-person'};
let status:number,data:string,payload:string;
beforeEach(()=>{
 status=200;data='{"status":1}';payload='';
 lookup.mockReset().mockResolvedValue([{address:'93.184.216.34',family:4}]);
 request.mockReset().mockImplementation((_,respond)=>{
  const res=Object.assign(new EventEmitter(),{statusCode:status,destroy:vi.fn()});
  return Object.assign(new EventEmitter(),{end:(body:string)=>{
   payload=body;
   respond(res);
   if(res.destroy.mock.calls.length)return;
   res.emit('data',Buffer.from(data));res.emit('end');
  }});
 });
});

it('blocks special-use addresses and rejects DNS with mixed public and private results',async()=>{
 for(const address of ['::1','::ffff:127.0.0.1','fe80::1','fd00::1','0.0.0.0','10.42.0.1','127.0.0.1','169.254.169.254',
  '192.168.10.2','172.16.2.1','100.64.0.1','224.0.0.1','2002:a00:1::','64:ff9b::7f00:1','2001:db8::1','bad'])
  expect(publicAddress(address),address).toBe(false);
 expect(publicAddress('2606:4700:4700::1111')).toBe(true);
 lookup.mockResolvedValueOnce([{address:'8.8.8.8',family:4},{address:'192.168.1.1',family:4}]);
 await expect(sendExtension(config,values)).rejects.toMatchObject({code:'extension_address'});
 expect(request).not.toHaveBeenCalled();
});
it('pins DNS for TLS, expands a real example and checks provider response without redirecting',async()=>{
 await sendExtension(config,values);
 expect(lookup).toHaveBeenCalledTimes(1);
 expect(request.mock.calls[0][0]).toMatchObject({hostname:'93.184.216.34',servername:'api.pushover.net',path:'/1/messages.json',
  port:443,method:'POST',agent:false,headers:{Host:'api.pushover.net','Idempotency-Key':values.id}});
 expect(JSON.parse(payload)).toMatchObject({user:values.recipient,token:config.secret,message:expect.stringContaining(values.code)});
 data='{"status":0}';
 await expect(sendExtension(config,values)).rejects.toMatchObject({code:'extension_rejected',uncertain:false});
 for(data of ['bad','{}','x'.repeat(65537)])await expect(sendExtension(config,values)).rejects.toMatchObject({uncertain:true});
 status=307;
 await expect(sendExtension(config,values)).rejects.toMatchObject({code:'extension_http_307'});
 expect(request).toHaveBeenCalledTimes(6);
});
it('uses authenticated encryption bound to a profile, account and unique lookup index',()=>{
 const a=protectRecipient(config,'a',values.recipient),b=protectRecipient(config,'b',values.recipient);
 expect(a.destination).toBe(b.destination);
 expect(a.sealed_destination).not.toBe(b.sealed_destination);
 expect(readRecipient(config,'a',a)).toBe(values.recipient);
 expect(()=>readRecipient(config,'a',b)).toThrow();
 expect(()=>readRecipient({...config,profile_id:'another'},'a',a)).toThrow();
 expect(()=>readRecipient(config,'a',{...a,destination:'tampered'})).toThrow();
});
