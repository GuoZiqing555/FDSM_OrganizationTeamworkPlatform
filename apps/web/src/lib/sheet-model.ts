import * as Y from 'yjs';
export type Point={r:number;c:number};
export type Range={r0:number;r1:number;c0:number;c1:number};
export type Relation={kind:'person'|'people'|'task'|'asset'|'document'|'task_deadline'|'task_state'|'task_assignees'|'task_notes';id:string;label:string;ids?:string[];items?:{id:string;label:string}[];value?:any;version?:number;can_edit?:boolean;unavailable?:boolean};
export const validCellRelation=(ref:any)=>ref&&['person','people','task','asset','document','task_deadline','task_state','task_assignees','task_notes'].includes(ref.kind)&&typeof ref.label==='string'&&(ref.kind==='people'?Array.isArray(ref.ids)&&ref.ids.length<=100&&ref.ids.every((id:any)=>typeof id==='string'):typeof ref.id==='string');
export type Alignment='left'|'center'|'right';
export type VerticalAlignment='top'|'middle'|'bottom';
export type Cell={text:string;bold:boolean;alignment?:Alignment;fontSize?:number;verticalAlignment?:VerticalAlignment;relation?:Relation};
export const MAX_ROWS=10000,MAX_COLS=120;
export const keyOf=(p:Point)=>p.r+':'+p.c;
export const bounds=(a:Point,b:Point):Range=>({r0:Math.min(a.r,b.r),r1:Math.max(a.r,b.r),c0:Math.min(a.c,b.c),c1:Math.max(a.c,b.c)});
export const contains=(s:Range,p:Point)=>p.r>=s.r0&&p.r<=s.r1&&p.c>=s.c0&&p.c<=s.c1;
export function columnLabel(i:number):string{return i<26?String.fromCharCode(65+i):columnLabel(Math.floor(i/26)-1)+columnLabel(i%26);}
export function each(s:Range,fn:(p:Point)=>void){for(let r=s.r0;r<=s.r1;r++)for(let c=s.c0;c<=s.c1;c++)fn({r,c});}
export function replaceText(text:Y.Text,value:string){const old=text.toString();if(old===value)return;let first=0,last=0;while(first<old.length&&first<value.length&&old[first]===value[first])first++;while(last<old.length-first&&last<value.length-first&&old[old.length-last-1]===value[value.length-last-1])last++;text.doc?.transact(()=>{text.delete(first,old.length-first-last);text.insert(first,value.slice(first,value.length-last));});}
export function readCell(doc:Y.Doc,p:Point):Cell{const k=keyOf(p);return {text:doc.getText('cell:'+k).toString(),bold:doc.getMap('bold').get(k)===true,relation:doc.getMap<Relation>('relations').get(k),alignment:doc.getMap<Alignment>('alignments').get(k),fontSize:doc.getMap<number>('fontSizes').get(k),verticalAlignment:doc.getMap<VerticalAlignment>('verticalAlignments').get(k)};}
export function writeCell(doc:Y.Doc,p:Point,cell:Cell){const k=keyOf(p);replaceText(doc.getText('cell:'+k),cell.relation?'':cell.text);doc.getMap('bold').set(k,cell.bold);const alignments=doc.getMap('alignments');if(cell.alignment)alignments.set(k,cell.alignment);else alignments.delete(k);const sizes=doc.getMap<number>('fontSizes');if(cell.fontSize)sizes.set(k,Math.max(10,Math.min(32,Math.round(cell.fontSize))));else sizes.delete(k);const vertical=doc.getMap('verticalAlignments');if(cell.verticalAlignment)vertical.set(k,cell.verticalAlignment);else vertical.delete(k);const refs=doc.getMap('relations');if(cell.relation)refs.set(k,{...cell.relation});else refs.delete(k);}
export function snapshot(doc:Y.Doc,s:Range){const rows:Cell[][]=[];for(let r=s.r0;r<=s.r1;r++){const row:Cell[]=[];for(let c=s.c0;c<=s.c1;c++)row.push(readCell(doc,{r,c}));rows.push(row);}return rows;}
export function clearRange(doc:Y.Doc,s:Range){doc.transact(()=>each(s,p=>{const cell=readCell(doc,p);writeCell(doc,p,{text:'',bold:cell.bold,alignment:cell.alignment,fontSize:cell.fontSize,verticalAlignment:cell.verticalAlignment});}));}
export function setAlignment(doc:Y.Doc,s:Range,value:Alignment){doc.transact(()=>each(s,p=>doc.getMap('alignments').set(keyOf(p),value)));}
export function setFontSize(doc:Y.Doc,s:Range,value:number){doc.transact(()=>each(s,p=>doc.getMap<number>('fontSizes').set(keyOf(p),Math.max(10,Math.min(32,Math.round(value))))));}
export function setVerticalAlignment(doc:Y.Doc,s:Range,value:VerticalAlignment){doc.transact(()=>each(s,p=>doc.getMap<VerticalAlignment>('verticalAlignments').set(keyOf(p),value)));}
export function setBold(doc:Y.Doc,s:Range,value:boolean){doc.transact(()=>each(s,p=>doc.getMap('bold').set(keyOf(p),value)));}
export function grow(doc:Y.Doc,r:number,c:number){const config=doc.getMap<number>('sheet');config.set('rows',Math.max(config.get('rows')||30,Math.min(MAX_ROWS,r+1)));config.set('columns',Math.max(config.get('columns')||10,Math.min(MAX_COLS,c+1)));}
export function pasteCells(doc:Y.Doc,start:Point,cells:Cell[][],selection?:Range){if(!cells.length||!cells[0]?.length)return;const height=cells.length,width=Math.max(...cells.map(r=>r.length));
 const tile=selection&&(selection.r1-selection.r0+1)%height===0&&(selection.c1-selection.c0+1)%width===0;
 const target={r0:start.r,c0:start.c,r1:Math.min(MAX_ROWS-1,tile?selection!.r1:start.r+height-1),c1:Math.min(MAX_COLS-1,tile?selection!.c1:start.c+width-1)};
 doc.transact(()=>{each(target,p=>{const cell=cells[(p.r-start.r)%height][(p.c-start.c)%width]||{text:'',bold:false};writeCell(doc,p,cell);});grow(doc,target.r1,target.c1);});return target;
}
export function moveRange(doc:Y.Doc,source:Range,dest:Point){const cells=snapshot(doc,source);if(dest.r<0||dest.c<0||dest.r+cells.length>MAX_ROWS||dest.c+cells[0].length>MAX_COLS)throw Error('移动范围超出表格边界');doc.transact(()=>{each(source,p=>writeCell(doc,p,{text:'',bold:false}));pasteCells(doc,dest,cells);});return bounds(dest,{r:dest.r+cells.length-1,c:dest.c+cells[0].length-1});}
export function fillRange(doc:Y.Doc,source:Range,target:Range,axis:'row'|'column'){
 const data=snapshot(doc,source),height=data.length,width=data[0].length;
 const numeric=(cell:Cell)=>!cell.relation&&cell.text.trim()!==''&&Number.isFinite(Number(cell.text));
 const series=(line:Cell[],offset:number):Cell=>{const repeated=line[((offset%line.length)+line.length)%line.length];if(line.length<2||!line.every(numeric))return repeated;
  const step=Number(line[1].text)-Number(line[0].text);if(!line.every((c,i)=>Math.abs(Number(c.text)-(Number(line[0].text)+step*i))<1e-8))return repeated;
  return {...repeated,text:String(Number((Number(line[0].text)+step*offset).toPrecision(12)))};
 };
 doc.transact(()=>{each(target,p=>{if(contains(source,p))return;const dr=p.r-source.r0,dc=p.c-source.c0;
  const cell=axis==='row'?series(data.map(row=>row[((dc%width)+width)%width]),dr):series(data[((dr%height)+height)%height],dc);writeCell(doc,p,cell);
 });grow(doc,target.r1,target.c1);});
}
function shiftDimensionMap(doc:Y.Doc,mapName:string,start:number,count:number,total:number,axis:'row'|'column',insert:boolean){
 const map=doc.getMap<any>(mapName),values=[...map.entries()].filter(([k])=>Number(k)>=start);for(const [key] of values)map.delete(key);
 for(const [key,value] of values){const n=Number(key);if(!insert&&n<start+count)continue;map.set(String(n+(insert?count:-count)),value);}
}
function shiftCells(doc:Y.Doc,start:number,count:number,total:number,axis:'row'|'column',insert:boolean,cols:number,rows:number){
 const keys=new Set<string>();doc.share.forEach((_,key)=>{if(/^cell:\d+:\d+$/.test(key))keys.add(key.slice(5));});for(const name of ['bold','relations','alignments','fontSizes','verticalAlignments'])for(const key of doc.getMap(name).keys())keys.add(key);
 const cells=[...keys].filter(key=>/^\d+:\d+$/.test(key)).map(key=>{const [r,c]=key.split(':').map(Number);return {p:{r,c},cell:readCell(doc,{r,c})};}).filter(({p})=>(axis==='row'?p.r:p.c)>=start);
 for(const {p} of cells){replaceText(doc.getText('cell:'+keyOf(p)),'');for(const name of ['bold','relations','alignments','fontSizes','verticalAlignments'])doc.getMap(name).delete(keyOf(p));}
 for(const {p,cell} of cells){const index=axis==='row'?p.r:p.c;if(!insert&&index<start+count)continue;const next={...p};if(axis==='row')next.r+=insert?count:-count;else next.c+=insert?count:-count;writeCell(doc,next,cell);}
}
export function insertRows(doc:Y.Doc,start:number,count=1){const config=doc.getMap<number>('sheet'),rows=Math.max(1,config.get('rows')||30),cols=Math.max(1,config.get('columns')||10);if(rows+count>MAX_ROWS)throw Error('已达到最大行数');doc.transact(()=>{shiftCells(doc,start,count,rows,'row',true,cols,rows);shiftDimensionMap(doc,'rowHeights',start,count,rows,'row',true);config.set('rows',rows+count);});}
export function deleteRows(doc:Y.Doc,start:number,count=1){const config=doc.getMap<number>('sheet'),rows=Math.max(1,config.get('rows')||30),cols=Math.max(1,config.get('columns')||10);if(rows-count<1)throw Error('表格至少保留一行');doc.transact(()=>{shiftCells(doc,start,count,rows,'row',false,cols,rows);shiftDimensionMap(doc,'rowHeights',start,count,rows,'row',false);config.set('rows',rows-count);});}
export function insertColumns(doc:Y.Doc,start:number,count=1){const config=doc.getMap<number>('sheet'),rows=Math.max(1,config.get('rows')||30),cols=Math.max(1,config.get('columns')||10);if(cols+count>MAX_COLS)throw Error('已达到最大列数');doc.transact(()=>{shiftCells(doc,start,count,cols,'column',true,cols,rows);shiftDimensionMap(doc,'columnWidths',start,count,cols,'column',true);config.set('columns',cols+count);});}
export function deleteColumns(doc:Y.Doc,start:number,count=1){const config=doc.getMap<number>('sheet'),rows=Math.max(1,config.get('rows')||30),cols=Math.max(1,config.get('columns')||10);if(cols-count<1)throw Error('表格至少保留一列');doc.transact(()=>{shiftCells(doc,start,count,cols,'column',false,cols,rows);shiftDimensionMap(doc,'columnWidths',start,count,cols,'column',false);config.set('columns',cols-count);});}
export function serializeTSV(rows:Cell[][]){return rows.map(row=>row.map(cell=>{const text=cell.relation?.label||cell.text;return /[\t\n\r"]/.test(text)?'"'+text.replace(/"/g,'""')+'"':text;}).join('\t')).join('\r\n');}
export function parseTSV(input:string):Cell[][]{
 const rows:string[][]=[[]];let value='',quoted=false;
 for(let i=0;i<input.length;i++){const c=input[i];if(c==='"'&&(quoted||value==='')){if(quoted&&input[i+1]==='"'){value+='"';i++;}else quoted=!quoted;}
 else if(!quoted&&(c==='\t'||c==='\n'||c==='\r')){rows.at(-1)!.push(value);value='';if(c!=='\t'){if(c==='\r'&&input[i+1]==='\n')i++;rows.push([]);}}else value+=c;}
 rows.at(-1)!.push(value);if(rows.length>1&&rows.at(-1)!.length===1&&rows.at(-1)![0]==='')rows.pop();
 return rows.slice(0,MAX_ROWS).map(row=>row.slice(0,MAX_COLS).map(text=>({text,bold:false})));
}
