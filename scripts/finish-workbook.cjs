const fs=require('fs');
// API and browser interpret the same persisted worksheet keys, without a process-global active tab.
fs.copyFileSync('apps/web/src/lib/workbook.ts','apps/api/src/workbook-format.ts');
let p='apps/web/src/lib/sheet-model.ts',s=fs.readFileSync(p,'utf8');
s=s.replace(/let activeSheet='';\r?\nexport const setActiveSheet=.*?;\r?\nexport const keyOf=.*?;\r?\n/,"export const keyOf=(p:Point)=>p.r+':'+p.c;\n");
s=s.replace('fontSize?:number;relation?', 'fontSize?:number;verticalAlignment?:VerticalAlignment;relation?');
s=s.replace("fontSize:doc.getMap<number>('fontSizes').get(k)","fontSize:doc.getMap<number>('fontSizes').get(k),verticalAlignment:doc.getMap<VerticalAlignment>('verticalAlignments').get(k)");
s=s.replace("const refs=doc.getMap('relations');","const vertical=doc.getMap('verticalAlignments');if(cell.verticalAlignment)vertical.set(k,cell.verticalAlignment);else vertical.delete(k);const refs=doc.getMap('relations');");
s=s.replace('fontSize:cell.fontSize}', 'fontSize:cell.fontSize,verticalAlignment:cell.verticalAlignment}');fs.writeFileSync(p,s);
p='apps/web/src/components/document-sheet.tsx';s=fs.readFileSync(p,'utf8');
s=s.replace(',setActiveSheet as setModelSheet','');
s=s.replace("import {SheetRelationPicker}","import {worksheet,worksheetIds} from '@/lib/workbook';\nimport {SheetRelationPicker}");
const start=s.indexOf(' const sheets=doc.getArray'),end=s.indexOf(' const rows=',start);s=s.slice(0,start)+s.slice(end);
s=s.replace('export function DocumentSheet(', 'function SheetGrid(');
const a=s.indexOf(' <div className="sheet-tabs"'),b=s.indexOf(' <div className="doc-toolbar',a);s=s.slice(0,a)+s.slice(b);
s=s.replace(',canvas,activeSheet]',',canvas]');
s=s.replace("verticalAlign:doc.getMap<VerticalAlignment>('verticalAlignments').get(keyOf(p))||'top',minHeight:heights[r]-1", "lineHeight:((cell.fontSize||13)+7)+'px',display:'flex',flexDirection:'column',justifyContent:cell.verticalAlignment==='middle'?'center':cell.verticalAlignment==='bottom'?'flex-end':'flex-start',height:heights[r]-1");
s=s.replace(':cell.text}</div></td>',':<span>{cell.text}</span>}</div></td>');
fs.writeFileSync(p,s);
