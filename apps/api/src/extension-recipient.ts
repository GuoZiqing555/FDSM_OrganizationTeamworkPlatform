import {createCipheriv,createDecipheriv,createHmac,randomBytes} from 'node:crypto';
import type {ExtensionConfig} from '../../../packages/notification-channels/types';

// A device key may grant permission to push. Use a blind index for uniqueness/rate limits
// and bind each encrypted value to its owner, even within a shared channel.
function keyFor(profile:ExtensionConfig,purpose:string){
 return createHmac('sha256',Buffer.from(profile.binding_key,'hex')).update(purpose).digest();
}
export function protectRecipient(profile:ExtensionConfig,account:string,value:string){
 const destination=createHmac('sha256',keyFor(profile,'lookup')).update(value).digest('hex');
 const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',keyFor(profile,'recipient'),iv);
 cipher.setAAD(Buffer.from(JSON.stringify([profile.profile_id,account,destination])));
 const encrypted=Buffer.concat([cipher.update(value,'utf8'),cipher.final()]);
 return {destination,sealed_destination:Buffer.concat([iv,cipher.getAuthTag(),encrypted]).toString('base64')};
}

export function readRecipient(profile:ExtensionConfig,account:string,row:{destination:string;sealed_destination:string|null}){
 if(!row.sealed_destination)throw new Error('缺少接收编号');
 const bytes=Buffer.from(row.sealed_destination,'base64');
 const cipher=createDecipheriv('aes-256-gcm',keyFor(profile,'recipient'),bytes.subarray(0,12));
 cipher.setAAD(Buffer.from(JSON.stringify([profile.profile_id,account,row.destination])));
 cipher.setAuthTag(bytes.subarray(12,28));
 return Buffer.concat([cipher.update(bytes.subarray(28)),cipher.final()]).toString('utf8');
}
