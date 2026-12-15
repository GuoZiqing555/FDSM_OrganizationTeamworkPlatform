import {taskBinding,isTemplateComponent,isActivityComponent as activityType,isVenueTask} from '../../../../packages/organization-assembly/catalog.cjs';
import type {FeatureSettings} from './features';
import {taskComponentFeatures, taskComponents} from './assembly';

export {activityType,isVenueTask};
export function canRemoveComponent(key:string|undefined,item:Item,items:Item[]){
 const required=taskBinding(key)?.requiredComponent;
 return item.type!==required||items.find(component=>component.type===required)!==item;
}
export const componentLabels = Object.fromEntries(
  Object.entries(taskComponents).flatMap(([id, definition]) => definition.label ? [[id, definition.label]] : []),
);


type Item = {type:string; state?:string};
type Context = {
  flags:FeatureSettings;
  ready:boolean;
  structural:boolean;
  components:Item[];
  venue?:boolean;
};

// An existing component can remain readable after switching to a simpler card.
// Adding a component and displaying saved data deliberately have different rules.
export function assembleTaskComponents({flags, ready, structural, components,venue=false}:Context) {
  const simple = ready && flags.task_card_mode === 'simple';
  function componentAvailable(type:string) {
    if(venue)return false;
    const feature = taskComponentFeatures.get(type);
    if (feature && (!ready || !flags[feature])) return false;
    return Object.hasOwn(taskComponents, type);
  }
  function canRestoreType(type:string) {
    return componentAvailable(type) && !(activityType(type) && components.some(item => item.type === type));
  }
  function canAddType(type:string) {
    if (!canRestoreType(type)) return false;
    if (structural) return isTemplateComponent(type);
    return simple ? !!taskComponents[type]?.simple : !activityType(type);
  }
  function sharesParentState(type:string) {
    return components.length === 1 || !!taskComponents[type]?.parentStatus;
  }
  function renderer(type:string) {
    if (!Object.hasOwn(taskComponents,type)) return undefined;
    return taskComponents[type]?.renderer ?? type;
  }
  return {simple, componentAvailable, canRestoreType, canAddType, sharesParentState, renderer};
}
