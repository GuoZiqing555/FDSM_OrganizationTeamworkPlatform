import {BadRequestException,ConflictException,ForbiddenException} from '@nestjs/common';
import {db,one} from './db';
import {audit,requireRole,type Actor} from './security';
import {requireFeature} from './feature-settings';
import {motionLevels,themeKeys,type Appearance,type OrganizationAppearance,type PersonalAppearance} from '../../../packages/organization-assembly/theme.cjs';
import {styles} from '../../../packages/organization-assembly/styles.cjs';

type Announcement={version:number;heading:string;content:string};
export async function organizationAppearance(){
 return (await one<OrganizationAppearance>('SELECT version,style,colors,motion_level,allow_personal FROM organization_appearance WHERE id=1'))!;
}

export async function personalAppearance(actor:Actor,organization:OrganizationAppearance):Promise<PersonalAppearance|null>{
 if(actor.anonymous||!organization.allow_personal)return null;
 return await one<PersonalAppearance>('SELECT version,style,colors,motion_level FROM account_appearance WHERE account_id=$1',[actor.id])
  ?? {version:0,style:null,colors:{},motion_level:null};
}

function appearanceValues(input:unknown){
 const {colors,style,motion_level}=(input??{}) as Partial<Appearance>;
 if(typeof style!=='string'||!Object.hasOwn(styles,style)||
    !colors||typeof colors!=='object'||Array.isArray(colors)||Object.entries(colors).some(([key,color])=>
    !(themeKeys as readonly string[]).includes(key)||typeof color!=='string'||!/^#[0-9a-f]{6}$/i.test(color)))
  throw new BadRequestException('请选择可用的风格和六位十六进制颜色');
 if(motion_level!==undefined&&!motionLevels.includes(motion_level))throw new BadRequestException('请选择可用的动效档位');
 return {style,colors,motion_level};
}

export async function saveAppearance(actor:Actor,input:unknown){
 requireRole(actor,'admin');
 const {expected_version,allow_personal}=(input??{}) as {expected_version?:number;allow_personal?:boolean};
 if(!Number.isInteger(expected_version)||allow_personal!==undefined&&typeof allow_personal!=='boolean')
  throw new BadRequestException('请检查组织外观设置');
 const {style,colors,motion_level}=appearanceValues(input);
 return db.transaction(async tx=>{
  if(motion_level!==undefined)requireFeature('animations');
  const next=await one<OrganizationAppearance>(`UPDATE organization_appearance SET version=version+1,style=$1,colors=$2,
   motion_level=COALESCE($4,motion_level),allow_personal=COALESCE($5,allow_personal)
   WHERE id=1 AND version=$3 RETURNING version,style,colors,motion_level,allow_personal`,
   [style,JSON.stringify(colors),expected_version,motion_level??null,allow_personal??null],tx);
  if(!next)throw new ConflictException('另一位管理员已经修改了外观，请重新加载');
  await audit(tx,actor,'update','organization_appearance',actor.id,null,next);
  return next;
 });
}

export async function savePersonalAppearance(actor:Actor,input:unknown){
 if(actor.anonymous)throw new ForbiddenException('请先登录');
 return db.transaction(async tx=>{
  // Serialize with changes to the organization switch, without locking out other members.
  const policy=await one<{allow_personal:boolean}>('SELECT allow_personal FROM organization_appearance WHERE id=1 FOR SHARE',[],tx);
  if(!policy?.allow_personal)throw new ForbiddenException('组织暂未开放个人外观');
  const {expected_version,follow_organization,allow_personal,account_id}=(input??{}) as Record<string,unknown>;
  if(!Number.isInteger(expected_version)||allow_personal!==undefined||account_id!==undefined||
     follow_organization!==undefined&&typeof follow_organization!=='boolean')
   throw new BadRequestException('请检查个人外观设置');
  const values=follow_organization?null:appearanceValues(input);
  if(values?.motion_level!==undefined)requireFeature('animations');
  // Keep the version on reset so a stale browser tab cannot recreate an earlier override.
  await tx.query('INSERT INTO account_appearance(account_id) VALUES($1) ON CONFLICT DO NOTHING',[actor.id]);
  const next=await one<PersonalAppearance>(`UPDATE account_appearance SET version=version+1,style=$3,colors=$4,
   motion_level=CASE WHEN $3::text IS NULL THEN NULL ELSE COALESCE($5,motion_level) END
   WHERE account_id=$1 AND version=$2 RETURNING version,style,colors,motion_level`,
   [actor.id,expected_version,values?.style??null,JSON.stringify(values?.colors??{}),values?.motion_level??null],tx);
  if(!next)throw new ConflictException('个人外观已在别处更新，请重新加载');
  return next;
 });
}

export async function announcement(){
 requireFeature('announcement');
 const row=(await one<Announcement>('SELECT version,heading,content FROM organization_announcement WHERE id=1'))!;
 return {...row,heading:row.heading??'组织公告',content:row.content??''};
}

export async function saveAnnouncement(actor:Actor,input:unknown){
 requireRole(actor,'admin');
 requireFeature('announcement');
 const {heading,content,expected_version}=(input??{}) as Partial<Announcement>&{expected_version?:number};
 if(!Number.isInteger(expected_version)||typeof heading!=='string'||!heading.trim()||heading.length>60||
    typeof content!=='string'||content.length>4000)throw new BadRequestException('请填写公告标题，正文最多 4000 字');
 return db.transaction(async tx=>{
  const next=await one<Announcement>(`UPDATE organization_announcement SET heading=$1,content=$2,version=version+1
    WHERE id=1 AND version=$3 RETURNING version,heading,content`,[heading.trim(),content.trim(),expected_version],tx);
  if(!next)throw new ConflictException('公告已更新，请重新加载');
  await audit(tx,actor,'update','organization_announcement',actor.id,null,{version:next.version});
  return next;
 });
}
