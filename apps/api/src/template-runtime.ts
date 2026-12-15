import {ConflictException} from '@nestjs/common';
import {randomUUID} from 'node:crypto';
import {db, type SqlClient} from './db';
import {featureSettings, requireFeature, type WorkspaceMode} from './feature-settings';
import type {Actor} from './security';
import {createTask} from './work';

export type Component={id?:string;type:string;label:string};
type TemplateDeadline='event'|'relative'|'previous_workday';
export type TaskDefinition={id:string;title:string;template_key:string;category?:string;components?:Component[];deadline_mode?:TemplateDeadline;offset_days?:number};

// A mode change must not race template instantiation.
export function withTemplateTransaction<T>(
  expectedMode: unknown, conflict: string, run: (tx:SqlClient, mode:WorkspaceMode) => Promise<T>,
) {
  return db.transaction(async tx => {
    requireFeature('project_templates');
    const mode = featureSettings().workspace_mode;
    if (expectedMode !== undefined && expectedMode !== mode) throw new ConflictException(conflict);
    return run(tx, mode);
  });
}

type Target = {project_id: string; event_id: string};
export async function addTemplateTasks(
  tx:SqlClient, actor:Actor, target:Target, tasks:ReadonlyArray<TaskDefinition>,
) {
  for (const task of tasks) {
    const base = {...target, title:task.title, template_key:task.template_key};
    const workspace = {
      ...(task.category ? {category:task.category} : {}),
      ...(task.components ? {components:task.components.map(component => ({
        ...component, id:randomUUID(), state:'todo', assignee_ids:[], asset_ids:[],
      }))} : {}),
    };
    const mode = task.deadline_mode ?? (task.offset_days !== undefined ? 'relative' : undefined);
    const deadline = mode ? {deadline_spec:{mode, offset_days:task.offset_days}} : {};
    await createTask(actor, {...base, workspace, ...deadline}, tx, null, null, true);
  }
}
