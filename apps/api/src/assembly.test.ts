import {describe, expect, it} from 'vitest';
import {
  componentFeatures, newOrganizationDefaults, resolveFeatures, simpleCardTypes,
} from '../../../packages/organization-assembly/catalog.cjs';
import {featureForRoute} from './feature-settings';

describe('organization feature assembly',()=>{
  it('uses one set of switches for every new organization',()=>{
    expect(newOrganizationDefaults).toMatchObject({workspace_mode:'two_level',task_card_mode:'simple'});
    const flags=resolveFeatures(newOrganizationDefaults);
    expect(Object.keys(flags).filter(key=>flags[key as keyof typeof flags]).sort()).toEqual(['animations','images','project_templates']);
    expect(featureForRoute('/api/organization/announcement')).toBe('announcement');
  });

  it('respects stored standalone switches', () => {
    expect(resolveFeatures({features:{ai:true, documents:false, review:false}}))
      .toMatchObject({ai:true, documents:false, review:false, project_templates:true});
  });

  it('uses the same feature keys for components and API routes', () => {
    expect(componentFeatures.get('document')).toBe(featureForRoute('/api/events/123/online-sheet'));
    expect(componentFeatures.get('review')).toBe(featureForRoute('/api/tasks/123/reviews'));
    expect(Object.keys(simpleCardTypes).sort()).toEqual(['message_board','personal_reminder','upload']);
    expect(featureForRoute('/api/projects/123')).toBeUndefined();
  });

  it('gates all organization template routes through the catalog',()=>{
    for(const path of ['/api/organization/templates','/api/admin/templates/id','/api/events/id/template'])
      expect(featureForRoute(path)).toBe('project_templates');
  });
});
