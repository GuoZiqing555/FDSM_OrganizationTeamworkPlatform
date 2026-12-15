'use strict';

// Shared by deployment, the organization API and Web.
// Keep this module pure. No org data, session state or framework imports.
const {features, taskBindings, taskComponents, taskStates, newOrganization} = require('./catalog.json');
const taskStateKeys=taskStates.map(item=>item.key);
const taskStateLookup=new Map(taskStates.flatMap(item=>[item.key,...item.aliases].map(key=>[key,item])));
const taskStatus=state=>taskStateLookup.get(state)??taskStateLookup.get('todo');
// Preserve unknown workflow values for business rules. Only the display uses a fallback.
function taskState(task){
  const state=task.workspace?.state||task.workflow_state||'todo';
  return taskStateLookup.get(state)?.key??state;
}
const definitions = Object.entries(features);
const managedDefaults = Object.freeze(Object.fromEntries(definitions.map(([id, spec]) => [id, spec.default])));
const newOrganizationDefaults = Object.freeze({
  workspace_mode: newOrganization.workspace_mode,
  task_card_mode: newOrganization.task_card_mode,
  features: Object.freeze(Object.fromEntries(definitions.map(([id]) => [id, newOrganization.enabled.includes(id)]))),
});
const initialFlags = Object.freeze(Object.fromEntries(definitions.map(([id, spec]) => [id, spec.initial ?? spec.default])));
const simpleCardTypes = Object.fromEntries(Object.entries(taskComponents)
  .filter(([, spec]) => spec.simple).map(([type, spec]) => [type, spec.label]));
const isTemplateComponent = type => Object.hasOwn(taskComponents, type) && taskComponents[type].template === true;
const isActivityComponent = type => !!taskComponents[type]?.activity;
const componentFeatures = new Map(definitions.flatMap(([id, spec]) =>
  (spec.components || []).map(type => [type, id])));

function resolveFeatures(settings) {
  const flags = {};
  for (const [id, spec] of definitions) {
    flags[id] = settings.features[id] ?? spec.default;
  }
  return flags;
}

const eventFieldTaskKeys = Object.keys(taskBindings).filter(key => taskBindings[key].eventField);
function taskBinding(key) {
  return Object.hasOwn(taskBindings,key)?taskBindings[key]:undefined;
}
function isVenueTask(task) {
  return taskBinding(task?.workspace?.template_key)?.eventField === 'location';
}

module.exports = {eventFieldTaskKeys,taskBinding,isVenueTask, taskStates,taskStateKeys,taskStatus,taskState, newOrganizationDefaults, managedDefaults, initialFlags,
  simpleCardTypes, componentFeatures, isActivityComponent, isTemplateComponent, resolveFeatures};
