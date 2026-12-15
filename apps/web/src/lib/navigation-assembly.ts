import type {LucideIcon} from 'lucide-react';
import {catalogIcon} from './catalog-icons';
import {featureVisible, navigation, orderedContributions, organizationHome} from './assembly';
import {adminSections,sectionBlockReason} from './admin-sections';
import type {FeatureSettings} from './features';
import {organizationCan} from './organization-permissions';
import type {PermissionId} from '../../../../packages/organization-permissions/types';
import type {Snapshot} from './organization-runtime';
import {personalSettings} from './appearance-assembly';
import {visibleLibraries} from './navigation';

type Context = {flags: FeatureSettings; ready: boolean; managed: boolean};
type Item = {id: string; order: number; href: string; label: string; description?: string; icon: LucideIcon};

export function organizationItems(snapshot?:Snapshot){
  if(!snapshot?.actor)return [];
  const {actor,features}=snapshot;
  const available:Record<string,boolean>={personal_appearance:!!personalSettings(snapshot)};
  return organizationHome.flatMap(entry=>{
    if((entry.role&&actor.role!==entry.role)||(entry.requires&&!available[entry.requires])||
       !featureVisible(entry.feature,features,true))return [];
    const edit=!!entry.editPermission&&organizationCan(actor,entry.editPermission as PermissionId,['admin']);
    if(entry.viewPermission&&!edit&&!organizationCan(actor,entry.viewPermission as PermissionId,'members'))return [];
    return [{id:entry.id,href:entry.href,label:entry.name,icon:catalogIcon(entry.icon),
      description:edit&&entry.editableText?entry.editableText:entry.text}];
  });
}

export function sidebarItems({managed,flags,ready}: Context) {
  return orderedContributions(navigation.filter(item => featureVisible(item.feature, flags, ready)).map(entry => ({
    ...entry, label:managed && entry.managedLabel ? entry.managedLabel : entry.label, icon:catalogIcon(entry.icon),
  })));
}

export function phoneItems(visible:ReturnType<typeof sidebarItems>){
  // Keep a fifth position for overflow. New contributions remain reachable even without a tab.
  const tabs=visible.filter(item=>item.phoneTab).slice(0,4);
  const more=visible.filter(item=>!tabs.includes(item));
  return {tabs,more};
}

export function phoneShortcuts(context:Context){
  const {more}=phoneItems(sidebarItems(context));
  if(more.length>2)return more.slice(0,4);
  return more.flatMap<Pick<Item,'id'|'href'|'label'|'icon'>>(entry=>
    entry.phoneExpand==='libraries'
      ?visibleLibraries(context.flags,context.ready).map(item=>({...item,icon:catalogIcon(item.icon)}))
      :[entry]);
}

export function adminItems(context:Context,shortcutsOnly=false) {
  return adminSections.flatMap((entry, order):Item[] => {
    if ((shortcutsOnly&&!entry.accountShortcut)||sectionBlockReason(entry,context)) return [];
    return [{id:'core/'+entry.key, order, href:entry.href,
      label:entry.title, description:entry.description, icon:entry.icon}];
  });
}
