import {BadRequestException} from '@nestjs/common';

export const FEATURE_TAGS=['摄影师','主持人','平面设计师','视频剪辑师','志愿者'];
export function featureTags(value:unknown,positions:readonly {name:string}[]):string[]{
 if(!Array.isArray(value)||value.length>100||value.some(t=>typeof t!=='string'||!t.trim()||t.length>80))throw new BadRequestException('标签无效');
 const tags=[...new Set(value.map(t=>t.trim()))];
 if(tags.some(t=>positions.some(position=>position.name===t)))throw new BadRequestException('职务请在身份或任职记录中设置，标签仅用于摄影师、志愿者等特色');
 return tags;
}
export const onlyVolunteer=(tags:string[])=>tags.length===1&&tags[0]==='志愿者';
