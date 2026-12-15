import type catalog from './catalog.json';

type Definitions = typeof catalog.features;
type Components = typeof catalog.taskComponents;
type WithKey<T, P extends string> = {[K in keyof T]: P extends keyof T[K] ? K : never}[keyof T];

export type Feature = keyof Definitions;
export const taskStates:typeof catalog.taskStates;
export const taskStateKeys:readonly string[];
export function taskStatus(state:unknown):typeof taskStates[number];
export function taskState(task:{workspace?:{state?:string}|null;workflow_state?:string}):string;
export type FeatureFlags = Record<Feature, boolean>;
export type WorkspaceMode = 'two_level' | 'three_level';
export type FeatureSettings = FeatureFlags & {workspace_mode: WorkspaceMode; task_card_mode: 'full' | 'simple'};
export type FeatureDefinition = {
  label: string;
  default: boolean;
  pages?: string[];
  api?: string[];
  components?: string[];
};
export const newOrganizationDefaults: Readonly<{workspace_mode: WorkspaceMode; task_card_mode: FeatureSettings['task_card_mode']; features: typeof managedDefaults}>;
export const managedDefaults: Readonly<FeatureFlags>;
export const initialFlags: Readonly<FeatureFlags>;
export const simpleCardTypes: Readonly<Record<WithKey<Components, 'simple'>, string>>;
export function isTemplateComponent(type:string):boolean;
export const eventFieldTaskKeys: readonly string[];
export function taskBinding(key?:string):{eventField?:'date'|'time'|'location';requiredComponent?:string}|undefined;
export function isVenueTask(task?:{title?:string;workspace?:{template_key?:string}} | null): boolean;
export function isActivityComponent(type:string): boolean;
export const componentFeatures: ReadonlyMap<string, Feature>;
export function resolveFeatures(settings: {
  features: Partial<FeatureFlags>;
}): FeatureFlags;
