// Synthetic fixture. No external meeting files are needed in CI or in the demo.
import JSZip from 'jszip';
import {readFile} from 'node:fs/promises';

const text=await readFile(new URL('./sample-minutes.txt',import.meta.url),'utf8');
const lines=text.trim().split(/\r?\n/);
export const paragraphCount=lines.length;

export async function sampleMinutes(){
 const doc=new JSZip();
 doc.file('[Content_Types].xml',`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
 </Types>`);
 doc.file('_rels/.rels',`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
 </Relationships>`);
 const body=lines.map(line=>'<w:p><w:r><w:t>'+line.replaceAll('&','&amp;').replaceAll('<','&lt;')+'</w:t></w:r></w:p>').join('');
 doc.file('word/document.xml',`<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`);
 return doc.generateAsync({type:'nodebuffer',compression:'DEFLATE'});
}
