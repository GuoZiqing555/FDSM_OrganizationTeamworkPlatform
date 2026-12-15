'use client';
import {initialFlags, type FeatureSettings} from '../../../../packages/organization-assembly/catalog.cjs';
import {useOrganizationRuntime} from './organization-runtime';

export type {FeatureSettings, Feature, WorkspaceMode} from '../../../../packages/organization-assembly/catalog.cjs';
const defaults: FeatureSettings = {...initialFlags, workspace_mode:'three_level', task_card_mode:'full'};

export function useFeatures() {
  const {snapshot, error, refresh} = useOrganizationRuntime();
  return {flags:snapshot?.features ?? defaults, ready:!!snapshot, error, refresh};
}
