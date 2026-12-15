import {taskConfig,validateTaskBinding} from './task-features';
import {expect,it} from 'vitest';
import {availableTaskPresets,catalog,eventTaskKeys,taskPreset} from './task-catalog';

it('resolves every listed preset and event default by its stable key',()=>{
 for(const item of catalog)expect(taskPreset(item.key)).toBe(item);
 for(const key of Object.values(eventTaskKeys).flat())expect(catalog).toContain(taskPreset(key));
 expect(availableTaskPresets(true)).toEqual(catalog);
 expect(availableTaskPresets(false)).toEqual(catalog.filter(item=>item.key!=='document'));
});

it('lists one badge checklist and preserves the text component of saved tasks',()=>{
 const badges=catalog.filter(item=>item.name==='团徽');
 expect(badges).toMatchObject([{key:'material-14',group:'特殊',components:[{type:'check'}]}]);
 expect(taskPreset('material-youth-committee')).toMatchObject({name:'团徽',components:[{type:'text'}]});
});

it.each(['date','time','document'])('protects %s components during creation and updates',type=>{
 const original=[{id:'built-in',type}];
 expect(()=>taskConfig({template_key:type,workspace:{components:[]}})).toThrow('内置组件');
 expect(()=>validateTaskBinding(type,[{id:'another',type}],original)).toThrow('内置组件');
 expect(()=>validateTaskBinding(type,original,[...original,{id:'extra',type:'text'}])).not.toThrow();
});
