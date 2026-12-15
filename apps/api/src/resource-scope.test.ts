import {expect,it} from 'vitest';
import {reconcileResourceScopes} from '../../../packages/organization-permissions/resource-scope.cjs';
import type {ResourcePolicy} from './resource-permissions';

const scope=(values:Partial<ResourcePolicy>):ResourcePolicy=>({
 mode:'restricted',minimum:'standard',account_ids:[],departments:[],position_ids:[],...values
});

it('expands view to include the edited tier and all selected audiences',()=>{
 const view=scope({minimum:'full',departments:['培训部']});
 const edit=scope({minimum:'basic',position_ids:['position-2'],account_ids:['actor']});
 const result=reconcileResourceScopes(view,edit,'edit');
 expect(result.view).toMatchObject({minimum:'basic',departments:['培训部'],position_ids:['position-2'],account_ids:['actor']});
 expect(result.edit).toEqual(edit);
});

it('removes revoked selections from editing and does not restore them on later view expansions',()=>{
 const edit=scope({minimum:'basic',departments:['培训部','组织部'],position_ids:['position-1'],account_ids:['one','two']});
 const narrowed=scope({minimum:'full',departments:['培训部'],account_ids:['two']});
 const first=reconcileResourceScopes(narrowed,edit,'view');
 expect(first.edit).toMatchObject({minimum:'full',departments:['培训部'],position_ids:[],account_ids:['two']});
 expect(reconcileResourceScopes(scope({mode:'authenticated'}),first.edit,'view').edit).toEqual(first.edit);
});

it('follows the edited mode when one audience includes all members',()=>{
 const members=scope({mode:'authenticated'});
 const publicView=scope({mode:'public'});
 const selected=scope({departments:['培训部']});
 expect(reconcileResourceScopes(selected,members,'edit').view.mode).toBe('authenticated');
 expect(reconcileResourceScopes(members,publicView,'view').edit.mode).toBe('authenticated');
 expect(reconcileResourceScopes(selected,members,'view').edit).toEqual(selected);
});
