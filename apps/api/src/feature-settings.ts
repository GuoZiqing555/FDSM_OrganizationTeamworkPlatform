import {ForbiddenException} from '@nestjs/common';
import {organizationSettings} from './deployed-organization';
import {
  componentFeatures, resolveFeatures, type Feature, type FeatureDefinition,
  type FeatureSettings, type WorkspaceMode,
} from '../../../packages/organization-assembly/catalog.cjs';

export type {Feature, FeatureSettings, WorkspaceMode};
const definitions: Record<Feature, FeatureDefinition> = require('../../../packages/organization-assembly/catalog.json').features;
const routes = (Object.entries(definitions) as [Feature, FeatureDefinition][]).flatMap(
  ([feature, spec]) => (spec.api ?? []).map(path => ({feature, pattern: new RegExp(path, 'i')})),
);

export function taskCardMode(org=organizationSettings()) {
  return (org ? org.task_card_mode : process.env.TASK_CARD_MODE) === 'simple' ? 'simple' : 'full';
}

export function featureSettings():FeatureSettings {
  const org=organizationSettings();
  // Standalone workspaces expose the full workbench without a deployment registry.
  return {
    ...resolveFeatures(org??{features:{ai:true}}),
    workspace_mode:org?.workspace_mode??'three_level',
    task_card_mode:taskCardMode(org),
  };
}

export function disabledFeature(feature: Feature) {
 return new ForbiddenException(`${definitions[feature].label}已关闭`);
}

export function requireFeature(feature: Feature) {
  const enabled = featureSettings()[feature];
  if (!enabled) throw disabledFeature(feature);
}

export function featureForRoute(path: string): Feature | undefined {
 return routes.find(route=>route.pattern.test(path))?.feature;
}

export function componentFeature(type: string): Feature | undefined {
 return componentFeatures.get(type);
}

export function enabledComponent(type: string, settings: FeatureSettings) {
 const feature = componentFeature(type);
 return !feature || settings[feature];
}
