import type {Feature,FeatureSettings} from './features';
import {featureVisible,libraries,navigation,routeGroups} from './assembly';
export type Crumb={label:string;href:string};
export const libraryEntries=libraries as {id:string;href:string;label:string;description:string;icon:string;feature?:Feature}[];
export const visibleLibraries=(flags:FeatureSettings,ready:boolean)=>
 libraryEntries.filter(entry=>featureVisible(entry.feature,flags,ready));
const navById=new Map(navigation.map(item=>[item.id,item]));
const home=navById.get('core.home')!,workspace=navById.get('core.workbench')!;
const organization=navById.get('core.organization')!,library=navById.get('core.library')!;
const ai:Crumb={label:'AI助手',href:'/ai'};
export function pageCrumbs(path:string,title:string):Crumb[]{
 const leaf={label:title,href:path};
 if(path==='/')return [home];
 if(path==='/organization')return [organization];
 if(path.startsWith('/organization/showcase/'))return [organization,{href:'/organization/showcase',label:'电子海报'},leaf];
 if(path.startsWith('/organization/'))return [organization,leaf];
 if(path==='/library')return [library];
 if(path==='/projects')return [workspace];
 if(path==='/ai')return [ai];
 if(path==='/documents')return [{label:'在线文档',href:path}];
 if(path==='/announcement')return [leaf];
 if(path.startsWith('/documents/'))return [{label:'在线文档',href:'/documents'},leaf];
 if(path.startsWith('/assets/'))return [library,{label:'文件库',href:'/assets'},leaf];
 const entry=libraryEntries.find(e=>e.href===path);
 if(entry)return [library,{label:entry.label,href:entry.href}];
 if(path==='/directory')return [organization,{label:'人员',href:path}];
 if(path.startsWith('/directory/'))return [organization,{label:'人员',href:'/directory'},leaf];
 if(path==='/people')return [organization,{label:'人员',href:'/directory'},{label:'人员档案',href:path}];
 if(path.startsWith('/people/'))return [organization,{label:'人员',href:'/directory'},leaf];
 if(path==='/admin'||path==='/reports')return [organization,leaf];
 if(path.startsWith('/admin/'))return [organization,{label:'管理设置',href:'/admin'},leaf];
 if(path==='/sharing')return [workspace,leaf];
 if(path==='/proposals')return [ai,{label:'审批队列',href:path}];
 if(path.startsWith('/proposals/'))return [ai,{label:'审批队列',href:'/proposals'},leaf];
 if(path.startsWith('/projects/')||path.startsWith('/events/')||path.startsWith('/tasks/'))return [workspace,leaf];
 return [home,leaf];
}
export function activeNavigation(path:string){
 return routeGroups.find(group=>
  group.prefixes.some(prefix=>path===prefix||path.startsWith(prefix+'/'))||
  group.libraries&&libraryEntries.some(entry=>path===entry.href||path.startsWith(entry.href+'/')))?.href??'/';
}
