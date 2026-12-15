import type {Appearance,OrganizationAppearance} from '../../../../packages/organization-assembly/theme.cjs';
import type {Snapshot} from './organization-runtime';

export type AppearanceScope='organization'|'personal';
export type AppearanceDraft=Appearance & {allow_personal?:boolean;follow_organization?:boolean};
type Context=Pick<Snapshot,'actor'|'appearance'|'personal_appearance'>;

export function personalSettings(snapshot:Context){
 return snapshot.actor&&snapshot.appearance.allow_personal?snapshot.personal_appearance:null;
}

export function memberAppearance(snapshot:Context):Appearance{
 const personal=personalSettings(snapshot);
 if(!personal?.style)return snapshot.appearance;
 return {...personal,style:personal.style,motion_level:personal.motion_level??snapshot.appearance.motion_level};
}

export type AppearanceSettings={
 personal:boolean;hasOverride:boolean;organization:OrganizationAppearance;saved:AppearanceDraft;animations:boolean;
};
export function appearanceSettings(snapshot:Snapshot,scope:AppearanceScope):AppearanceSettings|null{
 const personal=scope==='personal',own=personalSettings(snapshot);
 if(personal ? !own : snapshot.actor?.role!=='admin')return null;
 const organization=snapshot.appearance;
 const saved=personal&&own?{...memberAppearance(snapshot),version:own.version}:organization;
 return {personal,hasOverride:!!own?.style,organization,saved,animations:snapshot.features.animations};
}

export function appearanceUpdate({personal,saved,animations}:AppearanceSettings,draft:AppearanceDraft){
 const {version:expected_version,style,colors,motion_level}=draft;
 const motion=animations&&(personal||motion_level!==saved.motion_level)?{motion_level}:{};
 const body={expected_version,style,colors,...motion};
 if(personal)return {path:'me/appearance',body:draft.follow_organization?{expected_version,follow_organization:true}:body};
 return {path:'organization/appearance',body:{...body,allow_personal:draft.allow_personal}};
}
