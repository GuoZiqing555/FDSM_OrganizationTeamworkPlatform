import catalog from '../../../../packages/organization-assembly/catalog.json';
import {componentFeatures, type Feature, type FeatureSettings, type FeatureDefinition} from '../../../../packages/organization-assembly/catalog.cjs';

export const featureDefinitions: Record<Feature,FeatureDefinition> = catalog.features;
export function featureVisible(key: string | undefined, flags: FeatureSettings, ready: boolean) {
  return !key || (ready && Object.hasOwn(featureDefinitions,key) && flags[key as Feature]);
}

export const {navigation,libraries,sections,organizationHome,documentTypes,routeGroups}=catalog;
export const taskComponents:Record<string,{label?:string;simple?:boolean;activity?:boolean;parentStatus?:boolean;template?:boolean;renderer?:string}>=catalog.taskComponents;
export const regions=catalog.regions;
const pages = Object.entries(featureDefinitions).flatMap(([feature, definition]) =>
 (definition.pages ?? []).map(path => ({path, feature:feature as Feature})));
export const taskComponentFeatures = componentFeatures;

export function pageFeature(pathname:string){
 return pages.find(({path})=>pathname===path||pathname.startsWith(path+'/'))?.feature??
  libraries.find(({href})=>pathname===href)?.feature as Feature|undefined;
}

export function orderedContributions<T extends {id:string;order:number}>(entries:T[]){
 return entries.slice().sort((a,b)=>a.order-b.order||a.id.localeCompare(b.id));
}

export function assembleRegion<T>(name:keyof typeof regions, items:Readonly<Record<string,T>>){
 // Explicit order first, then entries computed from the current project or permissions.
 const keys = new Set([...regions[name], ...Object.keys(items)]);
 return [...keys].filter(id=>Object.hasOwn(items,id)).map(id=>({id,content:items[id]}));
}
