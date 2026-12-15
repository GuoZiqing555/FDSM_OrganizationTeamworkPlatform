import {BadRequestException,ForbiddenException,NotFoundException,ServiceUnavailableException} from '@nestjs/common';
import {readFileSync,statSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {createHash,timingSafeEqual} from 'node:crypto';
import type {OrganizationPermissions,PermissionTier} from '../../../packages/organization-permissions/types';

const settingsPath=process.env.ORG_MANAGED_SETTINGS;
export const managedOrganization=Boolean(settingsPath);
type ManagedSettings={
 name:string;logo:boolean;workspace_mode:'two_level'|'three_level';
 task_card_mode?:'full'|'simple';
 login?:{title:string;description:string;image_mode:'default'|'custom'|'none';mime?:string;digest?:string};
 features: Partial<import('../../../packages/organization-assembly/catalog.cjs').FeatureFlags>;
 quota_bytes:number;max_upload_mib:number;
 permissions?:OrganizationPermissions;
 permission_tiers?:PermissionTier[];
};
let cachedSettings:{stamp:string;value:ManagedSettings}|undefined;

export function organizationSettings():ManagedSettings|null{
 if(!settingsPath)return null;
 try{
  const {mtimeNs,ino,size}=statSync(settingsPath,{bigint:true});
  const stamp=`${mtimeNs}:${ino}:${size}`;
  if(cachedSettings?.stamp===stamp)return cachedSettings.value;
  const value=JSON.parse(readFileSync(settingsPath,'utf8')) as ManagedSettings;
  cachedSettings={stamp,value};
  return value;
 }
 catch{throw new ServiceUnavailableException('组织配置暂时不可读');}
}

export function organizationBrand(){
 const org=organizationSettings();
 const login=org?.login;
 const image=login?.image_mode==='none'?null:login?.image_mode==='custom'&&login.digest?
  '/api/organization/login-image?v='+login.digest:'/brand/homepage-bg.jpg';
 return {name:org?.name??'我的党建',logo_url:org?org.logo?'/api/organization/logo':null:'/brand/guan-logo.png',
  managed:!!org,
  login_title:login?.title??'欢迎回来',login_description:login?.description??'登录组织运营工作台',login_image_url:image};
}

export async function organizationLoginImage(){
 const login=organizationSettings()?.login;
 if(!settingsPath||login?.image_mode!=='custom'||!login.mime)throw new NotFoundException('未设置自定义登录页主图');
 const bytes=await readFile(settingsPath+'.login-image').catch(error=>{
  if(error.code==='ENOENT')throw new NotFoundException('登录页主图不可用');
  throw error;
 });
 return {bytes,mime:login.mime,digest:createHash('sha256').update(bytes).digest('hex')};
}

export function organizationLogo(){
 if(!organizationSettings()?.logo||!settingsPath)throw new BadRequestException('没有设置组织标志');
 return readFileSync(settingsPath+'.png');
}

export function requireInstanceAdministration(){
 throw new ForbiddenException('请在部署管理平台配置');
}

export function requireBridge(value:unknown){
 const secret=process.env.ORG_BRIDGE_SECRET;
 if(!managedOrganization||!secret||typeof value!=='string'||Buffer.byteLength(value)!==Buffer.byteLength(secret)||
    !timingSafeEqual(Buffer.from(value),Buffer.from(secret)))throw new ForbiddenException('部署服务身份无效');
}
