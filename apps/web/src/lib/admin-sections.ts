import {catalogIcon} from './catalog-icons';

import {featureDefinitions,featureVisible,sections} from './assembly';
import type {Feature,FeatureSettings} from './features';
export const adminSections=sections.map(section=>({...section,href:'/admin/'+section.key,icon:catalogIcon(section.icon)}));
type AdminContext={managed:boolean;flags:FeatureSettings;ready:boolean};

// Navigation and direct URLs (including detail pages) resolve the same section.
export function sectionBlockReason(section:typeof adminSections[number],{managed,flags,ready}:AdminContext){
 if(section.platform==='always'||managed&&section.platform==='managed')return '请在部署管理平台配置';
 if(section.feature&&!featureVisible(section.feature,flags,ready)){
  return ready?featureDefinitions[section.feature as Feature].label+'已关闭':'正在读取功能设置…';
 }
 return null;
}

export function adminAccess(key:string|undefined,role:string|undefined,context:AdminContext){
 const section=adminSections.find(s=>s.key===key);
 if(role!=='admin')return '仅系统管理员可访问';
 if(!key)return null;
 return section?sectionBlockReason(section,context):'管理页面不存在';
}
