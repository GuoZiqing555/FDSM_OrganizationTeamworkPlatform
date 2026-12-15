import {describe, expect, it} from 'vitest';
import {initialFlags,taskState,taskStatus,type FeatureSettings} from '../../../../packages/organization-assembly/catalog.cjs';
import {catalogIcons} from './catalog-icons';
import {assembleRegion, featureVisible, navigation, sections, organizationHome, libraries} from './assembly';
import {adminItems,organizationItems,sidebarItems,phoneItems,phoneShortcuts} from './navigation-assembly';
import {appearanceSettings,appearanceUpdate,memberAppearance} from './appearance-assembly';
import {adminAccess} from './admin-sections';
import type {Snapshot} from './organization-runtime';
import {assembleTaskComponents} from './task-assembly';

const flags:FeatureSettings = {...initialFlags, workspace_mode:'three_level', task_card_mode:'full'};
const context = {managed:true, flags, ready:true};

describe('site assembly', () => {
  it('expands only visible library shortcuts when at most two applications remain',()=>{
    const paths=(overrides:Partial<FeatureSettings>)=>phoneShortcuts({...context,flags:{
      ...flags,ai:false,images:true,gallery:false,volunteers:false,documents:false,announcement:false,...overrides,
    }}).map(item=>item.href);
    expect(paths({})).toEqual(['/assets','/library/organize','/images']);
    expect(paths({ai:true})).toEqual(['/ai','/assets','/library/organize','/images']);
    expect(paths({ai:true,images:false})).toEqual(['/ai','/assets','/library/organize']);
    expect(paths({ai:true,gallery:true,volunteers:true})).toHaveLength(6);
    expect(paths({ai:true,announcement:true})).toEqual(['/ai','/library','/announcement']);
  });
  it('keeps every visible contribution accessible on a phone, including excess tabs',()=>{
    const visible=sidebarItems({...context,flags:{...flags,ai:false,announcement:true}});
    const added={label:'新增',icon:visible[0].icon,order:100,id:'extra',href:'/extra',phoneTab:'新增'};
    const {tabs,more}=phoneItems([...visible,added]);
    expect(tabs).toHaveLength(4);
    expect(more).toContain(added);
    expect(more.some(item=>item.href==='/announcement')).toBe(true);
    expect([...tabs,...more].some(item=>item.href==='/ai')).toBe(false);
    expect(new Set([...tabs,...more])).toEqual(new Set([...visible,added]));
  });
  const snapshot:Snapshot={
    revision:'test',features:flags,brand:{name:'组织',managed:true,activation_available:false,
      logo_url:null,login_title:'',login_description:'',login_image_url:null},
    actor:{id:'member',username:'user',display_name:'用户',org_unit:null,role:'staff',permissions:{}},
    appearance:{allow_personal:true,style:'tide',colors:{},version:12,motion_level:'full'},
    personal_appearance:{style:'dusk',colors:{},version:3,motion_level:'subtle'},
  };
  it('uses the same access rules for the organization entry, editor and resolved appearance',()=>{
    expect(organizationItems(snapshot).map(item=>item.href)).toEqual(['/directory','/organization/appearance']);
    expect(appearanceSettings(snapshot,'organization')).toBeNull();
    expect(memberAppearance(snapshot).style).toBe('dusk');
    for(const unavailable of [{...snapshot,actor:null},{...snapshot,personal_appearance:null},
      {...snapshot,appearance:{...snapshot.appearance,allow_personal:false}}]){
      expect(organizationItems(unavailable).some(item=>item.href==='/organization/appearance')).toBe(false);
      expect(appearanceSettings(unavailable,'personal')).toBeNull();
      expect(memberAppearance(unavailable).style).toBe('tide');
    }
  });
  it('separates personal and organization writes and respects the platform motion setting',()=>{
    const admin={...snapshot,actor:{...snapshot.actor!,role:'admin'},features:{...flags,animations:false}};
    const own=appearanceSettings(admin,'personal')!,org=appearanceSettings(admin,'organization')!;
    expect(organizationItems(admin).map(x=>x.href)).toContain('/admin');
    expect(appearanceUpdate(own,{...own.saved,allow_personal:true})).toEqual({
      path:'me/appearance',body:{expected_version:3,style:'dusk',colors:{}}});
    expect(appearanceUpdate(own,{...own.saved,follow_organization:true}).body).toEqual({expected_version:3,follow_organization:true});
    expect(appearanceUpdate(org,org.saved)).toEqual({
      path:'organization/appearance',body:{expected_version:12,allow_personal:true,style:'tide',colors:{}}});
  });
  it('resolves workflow aliases without replacing unknown states in business rules',()=>{
    expect(taskState({workflow_state:'in_review'})).toBe('in_progress');
    expect(taskState({workflow_state:'cancelled',workspace:{state:'done'}})).toBe('done');
    expect(taskStatus('changes_requested').color).toBe('taskInProgress');
    expect(taskStatus('cancelled').color).toBe('taskDeferred');
    expect(taskState({workflow_state:'pending'})).toBe('pending');
    expect(taskStatus('pending').key).toBe('todo');
  });
  it('resolves every icon key from the shared catalog', () => {
    for (const entry of [...navigation, ...sections, ...organizationHome, ...libraries]) {
      expect(catalogIcons[entry.icon], entry.icon).toBeDefined();
    }
  });

  it('routes native features through organization settings', () => {
    expect(sidebarItems({...context,ready:false}).some(x=>x.href==='/ai')).toBe(false);
    expect(sidebarItems({...context,flags:{...flags,announcement:true}}).map(x=>x.href)).toContain('/announcement');
    expect(adminItems(context).map(x=>x.href)).toContain('/admin/appearance');
    expect(adminItems(context).some(x=>x.href==='/admin/workdays')).toBe(false);
  });

  it('keeps administration shortcuts and template URLs aligned with the visible sections',()=>{
    expect(adminItems(context,true).map(x=>x.href)).toEqual(['/admin/appearance']);
    for(const enabled of [false,true]){
      const input={...context,flags:{...flags,project_templates:enabled}};
      expect(adminItems(input).some(x=>x.href==='/admin/templates')).toBe(enabled);
      expect(adminAccess('templates','admin',input)===null).toBe(enabled);
      expect(adminAccess('templates','staff',input)).toBe('仅系统管理员可访问');
    }
    expect(adminAccess('audit','admin',context)).toBe('请在部署管理平台配置');
    expect(adminAccess('unknown','admin',context)).toBe('管理页面不存在');
  });

  it('evaluates the actual feature named by a contribution and waits for the snapshot', () => {
    expect(featureVisible('documents', flags, true)).toBe(true);
    expect(featureVisible('documents', flags, false)).toBe(false);
    expect(featureVisible('unknown', flags, true)).toBe(false);
    expect(featureVisible(undefined, flags, false)).toBe(true);
  });

  it('orders native entries and keeps dynamic items after them', () => {
    const items = assembleRegion('calendar.actions',{next:3,custom:4,previous:1,today:2});
    expect(items.map(x => x.content)).toEqual([1,2,3,4]);
  });

  it('distinguishes visibility, adding and rendering a task component', () => {
    const input = {flags, ready:true, structural:false, components:[{type:'text'},{type:'message_board'}]};
    const full = assembleTaskComponents(input);
    expect(full.canAddType('unknown')).toBe(false);
    expect(full.renderer('unknown')).toBeUndefined();
    expect(full.renderer('datetime')).toBe('time');
    expect(full.sharesParentState('document')).toBe(true);
    const simple = assembleTaskComponents({...input,flags:{...flags,task_card_mode:'simple'}});
    expect(simple.canAddType('upload')).toBe(true);
    expect(simple.canAddType('text')).toBe(false);
    expect(simple.canRestoreType('text')).toBe(true);
    expect(simple.canRestoreType('message_board')).toBe(false);
    expect(simple.componentAvailable('text')).toBe(true);
    expect(simple.canAddType('message_board')).toBe(false);
    expect(simple.canAddType('personal_reminder')).toBe(true);
    expect(assembleTaskComponents({...input, flags:{...flags, documents:false}}).canAddType('document')).toBe(false);
  });
});
