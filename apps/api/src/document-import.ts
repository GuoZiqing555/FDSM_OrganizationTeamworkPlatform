import {BadRequestException} from '@nestjs/common';
import {randomUUID} from 'node:crypto';
import {Readable} from 'node:stream';
import * as Y from 'yjs';
import ExcelJS from 'exceljs';
import mammoth from 'mammoth';

export async function importDocument(file:{name:string;buffer:Buffer},kind:string):Promise<Y.Doc>{
 const doc=new Y.Doc();
 try{
  if(kind==='sheet'){
   if(!/\.(xlsx|csv)$/i.test(file.name))throw new BadRequestException('实验解析支持 .xlsx、.csv；旧版 .xls 请先另存为 .xlsx');
   const book=new ExcelJS.Workbook();
   if(/\.csv$/i.test(file.name))await book.csv.read(Readable.from([file.buffer]));else await book.xlsx.load(file.buffer as any);
   if(book.worksheets.length>100)throw new BadRequestException('工作表超过 100 张，请拆分后导入');
   for(const [i,sheet] of book.worksheets.entries()){
    if(sheet.rowCount>10000||sheet.columnCount>120)throw new BadRequestException('实验解析每张表最多支持 10000 行、120 列');
    const id=i===0?'Sheet1':randomUUID(),prefix=i===0?'':id+'|';
    if(i)doc.getArray<string>('sheetTabs').push([id]);
    doc.getMap('sheetNames').set(id,sheet.name);
    const config=doc.getMap(prefix+'sheet');config.set('rows',Math.max(30,sheet.rowCount));config.set('columns',Math.max(10,sheet.columnCount));
    sheet.eachRow((row,r)=>{
     if(row.height)doc.getMap(prefix+'rowHeights').set(String(r-1),row.height/0.75);
     row.eachCell((cell,c)=>{
      const key=prefix+(r-1)+':'+(c-1);
      const plain=(v:any):string=>v==null?'':v instanceof Date?v.toISOString():typeof v!=='object'?String(v):v.richText?v.richText.map((part:any)=>part.text).join(''):v.text!==undefined?String(v.text):v.result!==undefined?plain(v.result):v.error||'';
      const text=plain(cell.value);if(text)doc.getText('cell:'+key).insert(0,text);
      if(cell.font?.bold)doc.getMap('bold').set(key,true);
      if(cell.font?.size)doc.getMap('fontSizes').set(key,Math.max(10,Math.min(32,cell.font.size)));
      if(['left','center','right'].includes(cell.alignment?.horizontal||''))doc.getMap('alignments').set(key,cell.alignment.horizontal);
      if(['top','middle','bottom'].includes(cell.alignment?.vertical||''))doc.getMap('verticalAlignments').set(key,cell.alignment.vertical);
     });
    });
    sheet.columns.forEach((column,c)=>{if(column.width)doc.getMap(prefix+'columnWidths').set(String(c),Math.max(32,column.width*7+5));});
   }
  }else if(kind==='word'){
   if(!/\.docx$/i.test(file.name))throw new BadRequestException('实验解析支持 .docx；旧版 .doc 请先另存为 .docx');
   const result=await mammoth.extractRawText({buffer:file.buffer});
   doc.getXmlFragment('default').insert(0,result.value.split(/\r?\n/).map(line=>{const p=new Y.XmlElement('paragraph');if(line)p.insert(0,[new Y.XmlText(line)]);return p;}));
  }else throw new BadRequestException('请选择 Word 或 Excel');
  return doc;
 }catch(error){doc.destroy();if(error instanceof BadRequestException)throw error;throw new BadRequestException('文件解析失败，请检查文件是否损坏、加密或格式不受支持');}
}
