import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {fireEvent,render,screen,cleanup,act} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as Y from 'yjs';
import {DocumentSheet} from './document-sheet';
import {writeCell,readCell,insertRows,deleteRows,insertColumns,deleteColumns} from '@/lib/sheet-model';
import {worksheet,worksheetIds} from '@/lib/workbook';
vi.mock('./task-dialog-redesign',()=>({TaskDialog:()=>null}));
vi.mock('@/lib/api',async importOriginal=>({...await importOriginal<typeof import('@/lib/api')>(),api:vi.fn(async(path:string)=>path==='directory'?[{id:'p1',display_name:'张三',org_unit:'培训部',username:'zhang'}]:[{id:'t1',title:'通知',project_id:'pj1',project_name:'新骨营',event_name:'开营'}])}));
let doc:Y.Doc;
beforeEach(()=>{
 doc=new Y.Doc();doc.getMap('sheet').set('rows',30);doc.getMap('sheet').set('columns',10);
 vi.stubGlobal('ResizeObserver',class{observe(){}disconnect(){}});
 vi.stubGlobal('PointerEvent',MouseEvent);
 vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue({font:'',measureText:(text:string)=>({width:text.length*13})} as any);
});
afterEach(()=>{cleanup();doc.destroy();vi.restoreAllMocks();vi.unstubAllGlobals();});
function setup(editable=true){const v=render(<DocumentSheet doc={doc} editable={editable}/>),viewport=v.container.querySelector('.sheet-viewport')!;vi.spyOn(viewport,'getBoundingClientRect').mockReturnValue({x:0,y:0,left:0,top:0,right:1000,bottom:600,width:1000,height:600,toJSON(){}});Object.defineProperty(viewport,'clientHeight',{value:600});Object.defineProperty(viewport,'clientWidth',{value:1000});return {...v,root:v.container.querySelector('.sheet-editor')!,viewport};}
function select(name:string){fireEvent.pointerDown(screen.getByRole('gridcell',{name}),{button:0});fireEvent.pointerUp(window);}
function clip(target:Element,type:string,values:Record<string,string>){const e=new Event(type,{bubbles:true,cancelable:true});Object.defineProperty(e,'clipboardData',{value:{getData:(k:string)=>values[k]||'',setData:(k:string,v:string)=>values[k]=v}});fireEvent(target,e);return values;}
describe('spreadsheet interactions',()=>{
 it('keeps sheets independent through switching, renaming, clipboard and reopening',()=>{
  writeCell(doc,{r:0,c:0},{text:'第一页',bold:false});const ui=setup();
  fireEvent.click(screen.getByRole('button',{name:'新建工作表'}));const second=worksheetIds(doc)[1];
  expect(screen.getByRole('gridcell',{name:'A1'}).textContent).toBe('');
  const root=ui.container.querySelector('.sheet-editor')!;
  clip(root,'paste',{'text/plain':'第二页'});select('A1');
  fireEvent.click(screen.getByRole('button',{name:'下对齐'}));fireEvent.click(screen.getByRole('button',{name:'增大字号'}));
  expect(readCell(worksheet(doc,second),{r:0,c:0})).toMatchObject({text:'第二页',verticalAlignment:'bottom',fontSize:14});
  fireEvent.click(screen.getByRole('button',{name:'重命名'}));fireEvent.change(screen.getByRole('textbox',{name:'工作表名称'}),{target:{value:'活动人员'}});fireEvent.keyDown(screen.getByRole('textbox',{name:'工作表名称'}),{key:'Enter'});
  fireEvent.click(screen.getByRole('tab',{name:'Sheet1'}));expect(screen.getByRole('gridcell',{name:'A1'}).textContent).toBe('第一页');expect(readCell(doc,{r:0,c:0}).verticalAlignment).toBeUndefined();
  fireEvent.click(screen.getByRole('tab',{name:'活动人员'}));expect(screen.getByRole('gridcell',{name:'A1'}).textContent).toBe('第二页');
  const reopened=new Y.Doc();Y.applyUpdate(reopened,Y.encodeStateAsUpdate(doc));expect(readCell(worksheet(reopened,second),{r:0,c:0})).toMatchObject({text:'第二页',verticalAlignment:'bottom',fontSize:14});reopened.destroy();
 });
 it('applies vertical alignment and font size to a selected range only',()=>{
  const {root}=setup();select('B1');fireEvent.keyDown(root,{key:'ArrowDown',shiftKey:true});fireEvent.click(screen.getByRole('button',{name:'上下居中'}));fireEvent.click(screen.getByRole('button',{name:'增大字号'}));
  expect(readCell(doc,{r:0,c:1})).toMatchObject({verticalAlignment:'middle',fontSize:14});expect(readCell(doc,{r:1,c:1})).toMatchObject({verticalAlignment:'middle',fontSize:14});expect(readCell(doc,{r:0,c:0}).verticalAlignment).toBeUndefined();
 });
 it('single click selects, double click edits, arrow keys and Shift extend selection',async()=>{
  const {root}=setup();select('A1');expect(screen.queryByRole('textbox')).toBeNull();
  fireEvent.keyDown(root,{key:'ArrowRight'});expect(screen.getByRole('gridcell',{name:'B1'}).getAttribute('aria-selected')).toBe('true');
  fireEvent.keyDown(root,{key:'ArrowDown',shiftKey:true});expect(screen.getByRole('gridcell',{name:'B1'}).getAttribute('aria-selected')).toBe('true');expect(screen.getByRole('gridcell',{name:'B2'}).getAttribute('aria-selected')).toBe('true');
  await userEvent.setup().dblClick(screen.getByRole('gridcell',{name:'B2'}));expect(screen.getByRole('textbox',{name:'编辑 B2'})).toBeTruthy();
  fireEvent.change(screen.getByRole('textbox'),{target:{value:'编辑内容'}});expect(readCell(doc,{r:1,c:1}).text).toBe('编辑内容');
  fireEvent.keyDown(screen.getByRole('textbox'),{key:'Enter'});expect(screen.queryByRole('textbox')).toBeNull();expect(screen.getByRole('gridcell',{name:'B3'}).getAttribute('aria-selected')).toBe('true');
 });
 it('supports rectangular drag selection, bulk bold, clipboard and Delete',()=>{
  const {root}=setup();fireEvent.pointerDown(screen.getByRole('gridcell',{name:'A1'}),{button:0});fireEvent.pointerMove(window,{clientX:220,clientY:80});fireEvent.pointerUp(window);
  expect(screen.getByRole('gridcell',{name:'B2'}).getAttribute('aria-selected')).toBe('true');
  clip(root,'paste',{'text/plain':'一\t二\n三\t四'});expect(readCell(doc,{r:1,c:1}).text).toBe('四');
  fireEvent.click(screen.getByTitle('选区加粗 / 取消加粗（Ctrl+B）'));expect(readCell(doc,{r:0,c:0}).bold).toBe(true);expect(readCell(doc,{r:1,c:1}).bold).toBe(true);
  fireEvent.keyDown(root,{key:'b',ctrlKey:true});expect(readCell(doc,{r:1,c:1}).bold).toBe(false);
  expect(clip(root,'copy',{})['text/plain']).toBe('一\t二\r\n三\t四');
  fireEvent.keyDown(root,{key:'Delete'});expect(readCell(doc,{r:0,c:0}).text).toBe('');expect(readCell(doc,{r:1,c:1}).text).toBe('');
 });
 it('fills arithmetic series and moves overlapping selections from their edge',()=>{
  writeCell(doc,{r:0,c:0},{text:'1',bold:false});writeCell(doc,{r:1,c:0},{text:'3',bold:false});
  const {root}=setup();select('A1');fireEvent.keyDown(root,{key:'ArrowDown',shiftKey:true});
  fireEvent.pointerDown(screen.getByTitle('拖动填充：复制或等差数列'),{clientX:181,clientY:95});fireEvent.pointerMove(window,{clientX:180,clientY:155});fireEvent.pointerUp(window);
  expect(readCell(doc,{r:2,c:0}).text).toBe('5');expect(readCell(doc,{r:3,c:0}).text).toBe('7');
  fireEvent.pointerDown(screen.getAllByTitle('拖动选区边缘移动并覆盖')[0],{clientX:60,clientY:33});fireEvent.pointerMove(window,{clientX:60,clientY:66});fireEvent.pointerUp(window);
  expect(readCell(doc,{r:0,c:0}).text).toBe('');expect(readCell(doc,{r:1,c:0}).text).toBe('1');expect(readCell(doc,{r:4,c:0}).text).toBe('7');
 });
 it('zooms with keyboard, Ctrl+wheel and trackpad gesture events',()=>{
  const {root,viewport}=setup();fireEvent.keyDown(root,{key:'+',ctrlKey:true});expect(screen.getByTitle('恢复 100%').textContent).toBe('110%');
  fireEvent.keyDown(root,{key:'-',ctrlKey:true});expect(screen.getByTitle('恢复 100%').textContent).toBe('100%');
  fireEvent.wheel(viewport,{deltaY:-100,ctrlKey:true});expect(Number(viewport.getAttribute('data-zoom'))).toBeGreaterThan(1);
  fireEvent.keyDown(root,{key:'0',ctrlKey:true});
  fireEvent(viewport,new Event('gesturestart',{cancelable:true}));const gesture=new Event('gesturechange',{cancelable:true});Object.defineProperty(gesture,'scale',{value:1.4});fireEvent(viewport,gesture);expect(screen.getByTitle('恢复 100%').textContent).toBe('140%');
 });
 it('clamps column widths and row heights and persists resizing',()=>{
  writeCell(doc,{r:0,c:0},{text:'很长的文字需要自动换行显示完整',bold:false});setup();
  fireEvent.pointerDown(screen.getAllByTitle('拖动调整列宽')[0],{clientX:180});fireEvent.pointerMove(window,{clientX:-100});fireEvent.pointerUp(window);expect(doc.getMap('columnWidths').get('0')).toBe(32);
  fireEvent.pointerDown(screen.getAllByTitle('拖动调整行高')[0],{clientY:400});fireEvent.pointerMove(window,{clientY:1});fireEvent.pointerUp(window);expect(Number(doc.getMap('rowHeights').get('0'))).toBeGreaterThan(32);
 });
 it('inserts exclusive relations, supports clearing, and allows typing inside the picker',async()=>{
  const {root}=setup();select('A1');fireEvent.click(screen.getByText('负责人'));
  const search=await screen.findByPlaceholderText('搜索名称');await userEvent.setup().type(search,'张');expect((search as HTMLInputElement).value).toBe('张');
  fireEvent.click(await screen.findByText('张三'));fireEvent.click(screen.getByRole('button',{name:'完成'}));expect(readCell(doc,{r:0,c:0}).relation?.label).toBe('张三');
  fireEvent.doubleClick(screen.getByRole('gridcell',{name:'A1'}));expect(screen.queryByRole('textbox')).toBeNull();expect(screen.getByRole('status').textContent).toContain('先按 Delete');
  fireEvent.keyDown(root,{key:'Delete'});expect(readCell(doc,{r:0,c:0}).relation).toBeUndefined();
 });
 it('keeps read-only results selectable and copyable without allowing changes',()=>{
  writeCell(doc,{r:0,c:0},{text:'结果',bold:false});const {root}=setup(false);select('A1');fireEvent.keyDown(root,{key:'Delete'});expect(readCell(doc,{r:0,c:0}).text).toBe('结果');expect(clip(root,'copy',{})['text/plain']).toBe('结果');
 });
 it('cuts immediately, preserves formatting on another sheet, and does not erase later edits at the source',()=>{
  writeCell(doc,{r:0,c:0},{text:'剪切内容',bold:true,fontSize:20});const ui=setup();select('A1');const data=clip(ui.root,'cut',{});expect(readCell(doc,{r:0,c:0}).text).toBe('');
  act(()=>writeCell(doc,{r:0,c:0},{text:'协作者新内容',bold:false}));fireEvent.click(screen.getByRole('button',{name:'新建工作表'}));const second=worksheetIds(doc)[1];clip(ui.container.querySelector('.sheet-editor')!,'paste',data);
  expect(readCell(worksheet(doc,second),{r:0,c:0})).toMatchObject({text:'剪切内容',bold:true,fontSize:20});expect(readCell(doc,{r:0,c:0}).text).toBe('协作者新内容');
 });
 it('sets one height and width across Shift-selected rows and columns, and accepts numeric font sizes',()=>{
  setup();fireEvent.click(screen.getByRole('rowheader',{name:'1'}));fireEvent.click(screen.getByRole('rowheader',{name:'3'}),{shiftKey:true});
  fireEvent.change(screen.getByRole('spinbutton',{name:'行高'}),{target:{value:'80'}});fireEvent.keyDown(screen.getByRole('spinbutton',{name:'行高'}),{key:'Enter'});expect([0,1,2].map(i=>doc.getMap('rowHeights').get(String(i)))).toEqual([80,80,80]);
  fireEvent.click(screen.getByRole('columnheader',{name:'B'}));fireEvent.click(screen.getByRole('columnheader',{name:'D'}),{shiftKey:true});fireEvent.change(screen.getByRole('spinbutton',{name:'列宽'}),{target:{value:'210'}});fireEvent.blur(screen.getByRole('spinbutton',{name:'列宽'}));expect([1,2,3].map(i=>doc.getMap('columnWidths').get(String(i)))).toEqual([210,210,210]);
  select('B1');fireEvent.change(screen.getByRole('spinbutton',{name:'字号'}),{target:{value:'24'}});fireEvent.keyDown(screen.getByRole('spinbutton',{name:'字号'}),{key:'Enter'});expect(readCell(doc,{r:0,c:1}).fontSize).toBe(24);
 });
 it('refreshes linked names and states and prevents cutting a generated event view',()=>{
  writeCell(doc,{r:0,c:0},{text:'',bold:false,relation:{kind:'task',id:'t1',label:'旧标题'}});const ui=render(<DocumentSheet doc={doc} editable={false} eventView bindings={{'0:0':{kind:'task',id:'t1',label:'新标题'}}}/>);
  expect(screen.getByTitle('打开新标题')).toBeTruthy();const root=ui.container.querySelector('.sheet-editor')!;select('A1');clip(root,'cut',{});expect(readCell(doc,{r:0,c:0}).relation?.id).toBe('t1');expect(screen.queryByTitle('拖动填充：复制或等差数列')).toBeNull();expect((screen.getByRole('spinbutton',{name:'行高'}) as HTMLInputElement).disabled).toBe(true);
 });
 it('inserts and deletes selected rows or columns while preserving cells, relations, sizes and sheets',()=>{
  writeCell(doc,{r:0,c:0},{text:'顶端',bold:true});writeCell(doc,{r:1,c:0},{text:'下移',bold:false,relation:{kind:'task',id:'t1',label:'任务'}});writeCell(doc,{r:0,c:1},{text:'右移',bold:false});
  doc.getMap('rowHeights').set('1',88);doc.getMap('columnWidths').set('1',240);
  insertRows(doc,1,2);expect(doc.getMap('sheet').get('rows')).toBe(32);expect(readCell(doc,{r:3,c:0})).toMatchObject({text:'',relation:{id:'t1'}});expect(doc.getMap('rowHeights').get('3')).toBe(88);expect(readCell(doc,{r:0,c:0}).text).toBe('顶端');
  deleteRows(doc,1,2);expect(doc.getMap('sheet').get('rows')).toBe(30);expect(readCell(doc,{r:1,c:0})).toMatchObject({text:'',relation:{id:'t1'}});
  insertColumns(doc,1,2);expect(doc.getMap('sheet').get('columns')).toBe(12);expect(readCell(doc,{r:0,c:3}).text).toBe('右移');expect(doc.getMap('columnWidths').get('3')).toBe(240);
  deleteColumns(doc,1,2);expect(doc.getMap('sheet').get('columns')).toBe(10);expect(readCell(doc,{r:0,c:1}).text).toBe('右移');
  const second=worksheet(doc,'Sheet2');second.getMap('sheet').set('rows',4);second.getText('cell:1:1').insert(0,'第二页');insertRows(doc,0,1);expect(second.getText('cell:1:1').toString()).toBe('第二页');
 });
 it('moves formatting-only and linked cells within the selected sheet',()=>{
  const first=worksheet(doc,'Sheet1'),second=worksheet(doc,'Sheet2');second.getMap('sheet').set('rows',5);second.getMap('sheet').set('columns',4);
  first.getMap('bold').set('1:1',true);second.getMap('fontSizes').set('1:1',22);second.getMap('relations').set('2:2',{kind:'task',id:'t1',label:'任务'});
  insertRows(second,1,2);expect(second.getMap('fontSizes').get('3:1')).toBe(22);expect(second.getMap('relations').get('4:2')).toMatchObject({id:'t1'});expect(first.getMap('bold').get('1:1')).toBe(true);
  deleteColumns(second,0,1);expect(second.getMap('fontSizes').get('3:0')).toBe(22);expect(second.getMap('relations').get('4:1')).toMatchObject({id:'t1'});
  expect([...doc.getMap('fontSizes').keys()]).toEqual(['Sheet2|3:0']);expect([...doc.getMap('relations').keys()]).toEqual(['Sheet2|4:1']);
  expect(()=>deleteRows(second,0,7)).toThrow('至少保留一行');expect(()=>deleteColumns(second,0,3)).toThrow('至少保留一列');
 });
 it('switches the toolbar for row and column headers and inserts around the selected range',()=>{
  writeCell(doc,{r:0,c:0},{text:'原第一行',bold:true});setup();
  fireEvent.click(screen.getByRole('rowheader',{name:'1'}));expect(screen.queryByRole('button',{name:'负责人'})).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'上方插入行'}));expect(readCell(doc,{r:1,c:0}).text).toBe('原第一行');expect(screen.getByRole('button',{name:'负责人'})).toBeTruthy();
  fireEvent.click(screen.getByRole('columnheader',{name:'A'}));fireEvent.click(screen.getByRole('columnheader',{name:'B'}),{shiftKey:true});
  fireEvent.click(screen.getByRole('button',{name:'右侧插入列'}));expect(doc.getMap('sheet').get('columns')).toBe(12);
  fireEvent.click(screen.getByRole('columnheader',{name:'A'}));fireEvent.click(screen.getByRole('button',{name:'删除所选列'}));expect(doc.getMap('sheet').get('columns')).toBe(11);expect(readCell(doc,{r:1,c:0}).text).toBe('');
 });
});
