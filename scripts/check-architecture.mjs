import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {posix as path} from 'node:path';
import {fileURLToPath} from 'node:url';
import ts from 'typescript';
import {styles} from '../packages/organization-assembly/styles.cjs';
import theme from '../packages/organization-assembly/theme.cjs';
import catalog from '../packages/organization-assembly/catalog.json' with {type: 'json'};

const regions = new Map();
function checkImports(app) {
  const root = fileURLToPath(new URL('../apps/' + app + '/src/', import.meta.url));
  const files = readdirSync(root, {recursive:true})
    .map(file => file.replaceAll('\\','/'))
    .filter(file => /(?<!\.d)(?<!\.test)\.tsx?$/.test(file));
  const graph = new Map(files.map(file => [file, new Set()]));

  for (const [file, edges] of graph) {
    const source = ts.createSourceFile(file, readFileSync(root + file, 'utf8'), ts.ScriptTarget.Latest, true);
    function add(specifier) {
      if (!specifier || !(specifier.startsWith('.') || specifier.startsWith('@/'))) return;
      const relative = specifier.startsWith('@/') ? specifier.slice(2) : path.join(path.dirname(file), specifier);
      const target = [relative, relative+'.ts', relative+'.tsx', relative+'/index.ts', relative+'/index.tsx']
        .find(name => graph.has(name));
      if (target) edges.add(target);
    }
    function visit(node) {
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
        const clause = node.importClause;
        const names = clause?.namedBindings?.elements ?? node.exportClause?.elements;
        if (!node.isTypeOnly && !clause?.isTypeOnly && (clause?.name || !names?.length || !names.every(s => s.isTypeOnly))) {
          add(node.moduleSpecifier?.text);
        }
      }
      if (ts.isCallExpression(node)) {
        if (node.expression.getText(source) === 'require') add(node.arguments[0]?.text);
      }
      if ((ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) && node.tagName.getText(source) === 'Region') {
        const slot = node.attributes.properties.find(p => p.name?.getText(source) === 'name')?.initializer;
        if (slot && ts.isStringLiteral(slot)) {
          const name = slot.text;
          if (!regions.has(name)) regions.set(name, new Set());
          const items = node.attributes.properties.find(p => p.name?.getText(source) === 'items')?.initializer;
          if (items && ts.isJsxExpression(items) && items.expression && ts.isObjectLiteralExpression(items.expression)) {
            for (const entry of items.expression.properties) {
              if (entry.name && (ts.isIdentifier(entry.name) || ts.isStringLiteral(entry.name))) {
                regions.get(name).add(entry.name.text);
              }
            }
          }
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }

  const done = new Set(), stack = [];
  function walk(file) {
    if (done.has(file)) return;
    const start = stack.indexOf(file);
    if (start !== -1) throw Error('循环依赖 ' + [...stack.slice(start),file].join(' → '));
    stack.push(file);
    for (const dependency of graph.get(file)) walk(dependency);
    stack.pop();
    done.add(file);
  }
  for (const file of graph.keys()) walk(file);
  console.log(app, files.length, '个源码文件未发现静态导入环');
}
checkImports('api');
checkImports('web');
assert.deepEqual([...regions.keys()].sort(), Object.keys(catalog.regions).sort(), '目录位置与页面挂载不一致');
function unique(keys, context) {
  assert.equal(new Set(keys).size, keys.length, context + ' 存在重复标识');
}
// Compare the union across mounts. Runtime entries from permissions and data
// are appended by assembleRegion and intentionally have no fixed ordering.
for (const [name, keys] of Object.entries(catalog.regions)) {
  unique(keys, name);
  assert.deepEqual(regions.get(name), new Set(keys), name + ' 的静态装配项与目录不一致');
}
for (const name of ['navigation','sections','libraries','organizationHome']) {
  const section = catalog[name];
  unique(section.map(entry => entry.id ?? entry.key), name);
  for (const entry of section) {
    assert.ok(entry.id || entry.key, name + ' 缺少标识');
    if (entry.feature) assert.ok(Object.hasOwn(catalog.features, entry.feature), '未知功能 ' + entry.feature);
  }
}
unique(catalog.newOrganization.enabled, '新组织预设');
for (const id of catalog.newOrganization.enabled) {
  assert.ok(Object.hasOwn(catalog.features, id), '新组织预设了未知功能 ' + id);
}
const features = Object.values(catalog.features);
unique(features.flatMap(feature => feature.pages ?? []), '功能页面');
const components = features.flatMap(feature => feature.components ?? []);
unique(components, '任务组件所属功能');
for (const [key,binding] of Object.entries(catalog.taskBindings)) {
  if (binding.requiredComponent) assert.ok(Object.hasOwn(catalog.taskComponents,binding.requiredComponent),'未知内置组件 '+key);
  if (binding.eventField) assert.ok(['date','time','location'].includes(binding.eventField),'未知活动字段 '+key);
}
for (const type of components) {
  assert.ok(Object.hasOwn(catalog.taskComponents, type), '未知任务组件 ' + type);
}
console.log(regions.size, '个装配位置与', [...regions.values()].reduce((n, items) => n + items.size, 0), '个静态装配项与目录一致');

const themeColors=theme.resolveTheme().colors;
const webRoot=fileURLToPath(new URL('../apps/web/src/',import.meta.url));
const stateCss=readFileSync(webRoot+'app/task-states.css','utf8').replace(/\s/g,'');
const identifiers=new Set();
for(const {key,color,aliases} of catalog.taskStates){
  for(const id of [key,...aliases]){
    assert.ok(!identifiers.has(id),'重复的任务状态或别名 '+id);
    identifiers.add(id);
  }
  assert.ok(theme.themeKeys.includes(color),'未知任务色 '+color);
  const rule=stateCss.split('[data-task-state="'+key+'"]{')[1]?.split('}')[0];
  for(const [role,suffix] of Object.entries({color:'',on:'Text',title:'Ink',tint:'Surface',ink:'SurfaceText',body:'Body'})){
    assert.ok(rule?.includes('--task-'+role+':var(--org-'+color+suffix+')'),'任务状态映射缺失 '+key+' / '+role);
  }
}
console.log(catalog.taskStates.length,'种任务状态的目录、别名和主题映射一致');
for(const file of readdirSync(webRoot,{recursive:true}).filter(name=>name.endsWith('.css'))){
  const css=readFileSync(webRoot+file,'utf8');
  for(const [,key] of css.matchAll(/var\(\s*--design-([\w-]+)/g)){
    for(const style of Object.values(styles))assert.ok(Object.hasOwn(style.tokens,key),file+' 引用了未定义的设计变量 '+key);
  }
  for(const [,key] of css.matchAll(/var\(\s*--org-([\w-]+)/g)){
    assert.ok(Object.hasOwn(themeColors,key),file+' 引用了未定义的主题颜色 '+key);
  }
}
console.log('组织界面的颜色及设计变量引用完整');
