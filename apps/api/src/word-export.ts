import * as Y from 'yjs';
import JSZip from 'jszip';
const xml=(v:any)=>String(v??'').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
/** Editable WordprocessingML, matching the supported rich-text editor nodes. */
export async function wordDocument(doc:Y.Doc,title:string){
 const zip=new JSZip(),relationships:string[]=[],types=new Set<string>();let imageId=0;
 const run=(text:string,attrs:any={})=>{let style='';if(attrs.bold)style+='<w:b/>';if(attrs.italic)style+='<w:i/>';if(attrs.strike)style+='<w:strike/>';const color=attrs.textStyle?.color||attrs.color;const hex=typeof color==='string'?color.replace(/^#/,''):'';if(/^[a-f0-9]{6}$/i.test(hex))style+=`<w:color w:val="${hex}"/>`;return `<w:r>${style?'<w:rPr>'+style+'</w:rPr>':''}${text.split('\n').map((s,i)=>(i?'<w:br/>':'')+`<w:t xml:space="preserve">${xml(s)}</w:t>`).join('')}</w:r>`;};
 const image=(node:Y.XmlElement)=>{
  const attrs=node.getAttributes(),match=/^data:image\/(png|jpeg|jpg|webp);base64,([a-z0-9+/=\s]+)$/i.exec(String(attrs.src||''));if(!match)return run(attrs.alt||'[图片]');
  const ext=match[1]==='jpeg'?'jpg':match[1],data=Buffer.from(match[2],'base64'),id=++imageId;let width=500,height=300;
  if(ext==='png'&&data.length>24){const w=data.readUInt32BE(16),h=data.readUInt32BE(20);if(w&&h){width=Math.min(500,w);height=width*h/w;}}
  if(ext==='jpg'){let i=2;while(i+8<data.length){if(data[i]!==255)break;const marker=data[i+1],size=data.readUInt16BE(i+2);if([192,193,194].includes(marker)){const h=data.readUInt16BE(i+5),w=data.readUInt16BE(i+7);if(w&&h){width=Math.min(500,w);height=width*h/w;}break;}if(size<2)break;i+=size+2;}}
  if(height>700){width*=700/height;height=700;}const cx=Math.round(width*9525),cy=Math.round(height*9525),rid='image'+id;
  zip.file(`word/media/${rid}.${ext}`,data);types.add(ext);relationships.push(`<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${rid}.${ext}"/>`);
  return `<w:r><w:drawing><wp:inline><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="${rid}" descr="${xml(attrs.alt||'')}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="${rid}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
 };
 const inline=(node:any):string=>node instanceof Y.XmlText?node.toDelta().map((d:any)=>typeof d.insert==='string'?run(d.insert,d.attributes):'').join(''):node instanceof Y.XmlElement?node.nodeName==='hardBreak'?'<w:r><w:br/></w:r>':node.nodeName==='image'?image(node):node.toArray().map(inline).join(''):'';
 const block=(node:any,prefix=''):string=>{
  if(node instanceof Y.XmlText)return '<w:p>'+run(prefix)+inline(node)+'</w:p>';
  if(!(node instanceof Y.XmlElement))return '';
  if(['bulletList','orderedList'].includes(node.nodeName))return node.toArray().map((n:any,i:number)=>block(n,node.nodeName==='bulletList'?'• ':`${i+1}. `)).join('');
  if(['listItem','blockquote'].includes(node.nodeName))return node.toArray().map((n:any,i:number)=>block(n,i===0?prefix:'')).join('');
  const heading=node.nodeName==='heading'?Math.min(2,Math.max(1,Number(node.getAttribute('level'))||1)):0;
  return `<w:p>${heading?`<w:pPr><w:pStyle w:val="Heading${heading}"/></w:pPr>`:''}${prefix?run(prefix):''}${inline(node)}</w:p>`;
 };
 const body=doc.getXmlFragment('default').toArray().map(n=>block(n)).join('')||'<w:p/>';
 const ns='xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';
 zip.file('word/document.xml',`<?xml version="1.0" encoding="UTF-8"?><w:document ${ns}><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134"/></w:sectPr></w:body></w:document>`);
 zip.file('word/styles.xml',`<?xml version="1.0" encoding="UTF-8"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:eastAsia="等线"/><w:sz w:val="24"/></w:rPr></w:rPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>${[1,2].map(i=>`<w:style w:type="paragraph" w:styleId="Heading${i}"><w:name w:val="heading ${i}"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:sz w:val="${i===1?40:32}"/></w:rPr></w:style>`).join('')}</w:styles>`);
 zip.file('word/_rels/document.xml.rels',`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="styles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>${relationships.join('')}</Relationships>`);
 zip.file('_rels/.rels','<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="document" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
 zip.file('[Content_Types].xml',`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${[...types].map(ext=>`<Default Extension="${ext}" ContentType="image/${ext==='jpg'?'jpeg':ext}"/>`).join('')}<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`);
 return {name:title+'.docx',buffer:await zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'})};
}
