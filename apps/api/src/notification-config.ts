import {readFileSync,statSync} from 'node:fs';
import {ServiceUnavailableException} from '@nestjs/common';
import type {ChannelConfiguration,NoticeChannel} from '../../../packages/notification-channels/types';

const file=process.env.ORG_NOTIFICATION_CONFIGURATION;
let cached:{stamp:string;value:ChannelConfiguration}|undefined;
export const channelContract=require('../../../packages/notification-channels/config.cjs') as {
 kinds:Record<string,string>;channels:Record<NoticeChannel,string>;keys:NoticeChannel[];validEmail(value:unknown):value is string;
};
export function notificationConfig():ChannelConfiguration|null{
 if(!file)return null;
 try{
  const {mtimeNs,size,ino}=statSync(file,{bigint:true}),stamp=`${mtimeNs}:${size}:${ino}`;
  if(cached?.stamp===stamp)return cached.value;
  const value=JSON.parse(readFileSync(file,'utf8')) as ChannelConfiguration;
  cached={stamp,value};
  return value;
 }catch(error:any){
  if(error.code==='ENOENT')return null;
  throw new ServiceUnavailableException('通知渠道配置暂不可用');
 }
}
