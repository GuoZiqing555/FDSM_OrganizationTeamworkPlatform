// Render the actual TSX with isolated hooks/services. Also defer state updaters
// until AFTER event.currentTarget is cleared, reproducing the collapse crash.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import ts from 'typescript';
import React from 'react';
import {randomUUID} from 'node:crypto';
import {renderToStaticMarkup} from 'react-dom/server';
const require=createRequire(import.meta.url);
let states=[],cursor=0,pending=[];
const hooks={...React,useState(initial){const index=cursor++;if(!(index in states))states[index]=typeof initial==='function'?initial():initial;return [states[index],value=>pending.push(()=>{states[index]=typeof value==='function'?value(states[index]):value;})];},useEffect(){},useMemo:fn=>fn()};
hooks.useRef=initial=>{const index=cursor++;if(!(index in states))states[index]={current:initial};return states[index];};
const shell={Shell:({title,eyebrow,children})=>React.createElement('main',null,React.createElement('h1',null,title),eyebrow,children),Empty:({title,children})=>React.createElement('section',null,title,children),roleLabel:x=>x};
const noop=()=>null;
const mocks={react:hooks,'next/link':({children,...props})=>React.createElement('a',props,children),'@/components/shell':shell,'@/lib/use-departments':{useDepartments:()=>['培训部']},'@/lib/use-actor':{useActor:()=>null},'./library-tabs':{LibraryTabs:noop},'@/lib/api':{api:async()=>[],patch:async()=>({}),post:async()=>({}),remove:async()=>({})}};
function load(file){const output=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;const exports={};vm.runInNewContext(output,{exports,require:name=>name in mocks?mocks[name]:name.startsWith('@/components/')?new Proxy({},{get:()=>noop}):require(name),console,crypto:{randomUUID}});return exports;}
mocks['@/lib/semesters']=load('apps/web/src/lib/semesters.ts');
mocks['@/lib/identities']=load('apps/web/src/lib/identities.ts');
const directory=load('apps/web/src/components/directory-view.tsx');
mocks['@/components/directory-view']=directory;
function reset(){states=[];pending=[];cursor=0;}
function render(Component,props={}){cursor=0;return Component(props);}
function flush(){while(pending.length)pending.shift()();}
function nodes(tree){if(!tree||typeof tree!=='object')return [];return [tree,...React.Children.toArray(tree.props?.children).flatMap(nodes)];}
for(const volunteersOnly of [false,true]){
 reset();const tree=render(directory.DirectoryView,{volunteersOnly});const html=renderToStaticMarkup(tree);
 assert.ok(html.includes(volunteersOnly?'志愿者库':'人员'));
 for(const label of ['筛选人员','全部学期','全部部门','全部项目','搜索','姓名','没有符合条件的人员'])assert.ok(html.includes(label),label);
 assert.ok(!/\\u[0-9a-f]{4}|�| \? /i.test(html),html);
 assert.ok(html.includes('全部身份'));assert.ok(!html.includes('负责人'));
 assert.deepEqual(Array.from(directory.PEOPLE_TAGS),['摄影师','主持人','平面设计师','视频剪辑师','志愿者']);
 const semesterSelect=nodes(tree).find(n=>n.type==='select');
 assert.equal(semesterSelect.props.value,volunteersOnly?'':mocks['@/lib/semesters'].semesterKey(mocks['@/lib/semesters'].currentSemester()));
}
const Admin=load('apps/web/src/app/admin/page.tsx').default;
reset();
const adminHtml=renderToStaticMarkup(render(Admin));
for(const identity of mocks['@/lib/identities'].IDENTITIES)assert.ok(adminHtml.includes(identity));
assert.ok(!/\?{3,}|执行者|访客/.test(adminHtml));
for(let i=0;i<40;i++){
 const panel=nodes(render(Admin)).find(n=>n.type==='details');const expanded=i%2===1;
 const event={currentTarget:{open:expanded},target:{open:expanded}};
 panel.props.onToggle(event);event.currentTarget=null;event.target=null;
 flush();assert.equal(nodes(render(Admin)).find(n=>n.type==='details').props.open,expanded);
}
function input(label){return nodes(render(Admin)).find(n=>n.type==='input'&&n.props['aria-label']===label);}
input('姓名').props.onChange({target:{value:'王老师'}});flush();assert.equal(input('登录用户名').props.value,'王老师');
input('登录用户名').props.onChange({target:{value:'我选择的用户名'}});flush();
input('姓名').props.onChange({target:{value:'张老师'}});flush();assert.equal(input('登录用户名').props.value,'我选择的用户名');
input('登录用户名').props.onChange({target:{value:''}});flush();
input('姓名').props.onChange({target:{value:'李老师'}});flush();assert.equal(input('登录用户名').props.value,'李老师');
// Rapid repeated clicks must issue one page request; a refresh must win over
// an older in-flight page, so deleted/edited accounts cannot reappear.
reset();
const requests=[];
mocks['@/lib/api'].api=route=>new Promise(resolve=>requests.push({route,resolve}));
nodes(render(Admin)).filter(n=>n.type==='details')[1].props.onToggle({target:{open:true}});
flush();
assert.equal(requests[0].route,'people?limit=50&offset=0');
const batch=Array.from({length:50},(_,i)=>({id:String(i),display_name:'同名',username:'account-'+i,role:'staff'}));
requests[0].resolve(batch);await new Promise(setImmediate);flush();
const more=nodes(render(Admin)).find(n=>n.type==='button'&&n.props.children==='加载更多人员');
more.props.onClick();more.props.onClick();flush();
assert.equal(requests.length,2);
assert.equal(requests[1].route,'people?limit=50&offset=50');
nodes(render(Admin)).find(n=>n.props?.onChanged).props.onChanged();flush();
assert.equal(requests[2].route,'people?limit=50&offset=0');
requests[2].resolve([{id:'new',display_name:'更新后',username:'new',role:'staff'}]);
await new Promise(setImmediate);flush();
requests[1].resolve([{id:'stale',display_name:'旧数据',username:'old',role:'staff'}]);
await new Promise(setImmediate);flush();
const peopleRows=nodes(render(Admin)).filter(n=>n.props?.className==='list-row');
assert.equal(peopleRows.length,1);assert.ok(JSON.stringify(peopleRows).includes('更新后'));
console.log('People UI regressions passed: Chinese rendering, semester defaults, 40 deferred collapse/expand events, editable username defaults, duplicate page requests and stale responses.');

// Exercise the lazy roster table and the preview -> explicit namesake choice -> save flow.
const Roster=load('apps/web/src/components/semester-roster.tsx').SemesterRoster;
reset();const rosterCalls=[];
const rosterData={revision:'revision',departments:[{id:'training',name:'培训部'},{id:'10000000-0000-4000-8000-000000000006',name:'秘书团&指导老师'}],entries:[]};
mocks['@/lib/api'].api=async route=>{rosterCalls.push(route);return rosterData;};
mocks['@/lib/api'].post=async(route,body)=>{rosterCalls.push({route,body});if(route.endsWith('/apply'))return {assigned:1,created:[]};return {revision:'revision',ready:!!body.entries[0].choice,removed:[],items:body.entries.map(e=>({...e,issue:e.choice?'':'同名人员，请选择具体账号',candidates:[{id:'one',display_name:e.name,username:'first',appointments:[]},{id:'two',display_name:e.name,username:'second',appointments:[]}]}))};};
const button=(text)=>nodes(render(Roster)).find(n=>n.type==='button'&&n.props.children===text);
await button('重新加载').props.onClick();await new Promise(setImmediate);flush();
let rosterHtml=renderToStaticMarkup(render(Roster));for(const word of ['秘书长','副秘书长','指导老师','部长助理','干事'])assert.ok(rosterHtml.includes(word));
nodes(render(Roster)).find(n=>n.type==='textarea'&&n.props['aria-label']==='培训部干事新增人员').props.onChange({target:{value:'同名同学'}});flush();
button('预览账号匹配与任职变更').props.onClick();await new Promise(setImmediate);flush();
assert.ok(!button('确认保存所选学期任职表'));
const choice=nodes(render(Roster)).filter(n=>n.type==='select').find(n=>React.Children.toArray(n.props.children).some(c=>c.props?.value==='new'));
choice.props.onChange({target:{value:'two'}});flush();
button('重新核对').props.onClick();await new Promise(setImmediate);flush();
assert.ok(button('确认保存所选学期任职表'));button('确认保存所选学期任职表').props.onClick();await new Promise(setImmediate);flush();
assert.equal(rosterCalls.find(c=>c.route?.endsWith('/apply')).body.entries[0].choice,'two');
assert.ok(renderToStaticMarkup(render(Roster)).includes('已保存 1 条任职'));
console.log('Semester roster UI passed: position rows, explicit namesake selection, preview gating, apply and refresh.');
