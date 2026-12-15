import {spawn} from 'node:child_process';
import path from 'node:path';
import JSZip from 'jszip';
import {SaxesParser, type SaxesTagNS} from 'saxes';
import sharp from 'sharp';
import {boundedImage} from './media';

export const maxPosterSourceBytes=32*1024**2;
const maxPixels=32_000_000;
const maxMarkup=512*1024;
const presentationNamespace='http://schemas.openxmlformats.org/presentationml/2006/main';
const drawingNamespace='http://schemas.openxmlformats.org/drawingml/2006/main';
const wordNamespace='http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const relationNamespace='http://schemas.openxmlformats.org/officeDocument/2006/relationships';

function rasterInput(buffer:Buffer){
 return buffer.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))||
  buffer.subarray(0,3).equals(Buffer.from([255,216,255]))||
  buffer.toString('ascii',0,4)==='RIFF'&&buffer.toString('ascii',8,12)==='WEBP'||
  ['GIF87a','GIF89a'].includes(buffer.toString('ascii',0,6))||
  ['ftypavif','ftypavis'].includes(buffer.toString('ascii',4,12));
}

async function rasterPreview(input:Buffer,limit=1440){
 if(!rasterInput(input))return null;
 return sharp(input,{limitInputPixels:maxPixels,autoOrient:true})
  .resize({width:limit,height:limit,fit:'inside',withoutEnlargement:true})
  .webp({quality:80}).toBuffer();
}

function pdfCover(input:Buffer):Promise<Buffer|null>{
 if(input.toString('ascii',0,5)!=='%PDF-')return Promise.resolve(null);
 return new Promise(resolve=>{
  const env=Object.fromEntries(Object.entries(process.env).filter(([name])=>/^(PATH|PATHEXT|SYSTEMROOT|WINDIR|TEMP|TMP|TMPDIR|HOME|USERPROFILE|LANG|LC_.*)$/i.test(name)));
  const child=spawn('pdftoppm',['-f','1','-l','1','-singlefile','-scale-to','1440','-png','-'],{env,windowsHide:true,stdio:['pipe','pipe','ignore']});
  const parts:Buffer[]=[];
  let bytes=0,exceeded=false;
  const timer=setTimeout(()=>{exceeded=true;child.kill('SIGKILL');},12000);
  const finish=(result:Buffer|null)=>{clearTimeout(timer);resolve(result);};
  child.once('error',()=>finish(null));
  child.once('close',code=>finish(code===0&&!exceeded&&bytes?Buffer.concat(parts,bytes):null));
  child.stdout.on('data',(part:Buffer)=>{
   if(exceeded)return;
   bytes+=part.length;
   if(bytes>8*1024**2){exceeded=true;child.kill('SIGKILL');return;}
   parts.push(part);
  });
  child.stdin.on('error',()=>{});
  child.stdin.end(input);
 });
}

async function entry(zip:JSZip,name:string,limit:number){
 const file=zip.file(name);
 return file?boundedImage(file,limit):null;
}

const attribute=(tag:SaxesTagNS,name:string,uri='')=>Object.values(tag.attributes).find(item=>item.uri===uri&&item.local===name)?.value;
function parseXml(buffer:Buffer,onTag:(tag:SaxesTagNS)=>void,onText?:(text:string)=>void,onClose?:(tag:SaxesTagNS)=>void){
 const parser=new SaxesParser({xmlns:true});
 parser.on('doctype',()=>{throw new Error('Unsupported Office document declaration');});
 parser.on('opentag',onTag);
 if(onText)parser.on('text',onText);
 if(onClose)parser.on('closetag',onClose);
 parser.write(buffer.toString('utf8')).close();
}

async function relations(zip:JSZip,owner:string){
 const file=await entry(zip,path.posix.join(path.posix.dirname(owner),'_rels',path.posix.basename(owner)+'.rels'),maxMarkup);
 const matches=new Map<string,string>();
 if(!file)return matches;
 parseXml(file,tag=>{
  if(tag.local!=='Relationship'||attribute(tag,'TargetMode')==='External')return;
  const id=attribute(tag,'Id'),target=attribute(tag,'Target');
  if(!id||!target)return;
  const member=target.startsWith('/')?path.posix.normalize(target).slice(1):path.posix.join(path.posix.dirname(owner),target);
  matches.set(id,member);
 });
 return matches;
}

function readableParagraphs(xml:Buffer,namespace:string){
 const lines:string[]=[];
 let paragraph='',reading=false;
 parseXml(xml,tag=>{
  if(tag.uri!==namespace)return;
  if(tag.local==='p')paragraph='';
  if(tag.local==='t')reading=true;
 },value=>{if(reading&&paragraph.length<600)paragraph+=value.slice(0,600-paragraph.length);},tag=>{
  if(tag.uri!==namespace)return;
  if(tag.local==='t')reading=false;
  if(tag.local==='p'&&paragraph.trim()&&lines.length<12)lines.push(paragraph.trim());
 });
 return lines;
}

async function slideContents(zip:JSZip){
 const file=await entry(zip,'ppt/presentation.xml',maxMarkup);
 if(!file)return null;
 const order:string[]=[];
 parseXml(file,tag=>{
  if(tag.uri===presentationNamespace&&tag.local==='sldId'){
   const id=attribute(tag,'id',relationNamespace);
   if(id&&order.length<8)order.push(id);
  }
 });
 const slides=await relations(zip,'ppt/presentation.xml');
 for(const id of order){
  const member=slides.get(id);
  if(!member||!/^ppt\/slides\/[^/]+\.xml$/.test(member))continue;
  const xml=await entry(zip,member,maxMarkup);
  if(!xml)continue;
  let hidden=false;
  const embedded:string[]=[];
  parseXml(xml,tag=>{
   if(tag.uri===presentationNamespace&&tag.local==='sld')hidden=['false','0'].includes(attribute(tag,'show')||'');
   if(tag.uri===drawingNamespace&&tag.local==='blip'){
    const image=attribute(tag,'embed',relationNamespace);
    if(image&&embedded.length<4)embedded.push(image);
   }
  });
  if(hidden)continue;
  const text=readableParagraphs(xml,drawingNamespace);
  const links=embedded.length?await relations(zip,member):new Map<string,string>();
  for(const image of embedded){
   const asset=links.get(image);
   if(!asset||!/^ppt\/media\/[^/]+\.(png|jpe?g|webp|gif|avif)$/i.test(asset))continue;
   const bytes=await entry(zip,asset,8*1024**2).catch(()=>null);
   const preview=bytes&&await rasterPreview(bytes,900).catch(()=>null);
   if(preview)return {text,image:preview};
  }
  if(text.length)return {text,image:null};
 }
 return null;
}

const xmlText=(input:string)=>input.replace(/[\x00-\x1f\x7f]/g,' ').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[char]||''));
function wrap(text:string,length:number,rows:number){
 const chunks=Array.from(text.replace(/\s+/g,' ').trim());
 const lines:string[]=[];
 let start=0;
 while(start<chunks.length&&lines.length<rows){
  let end=Math.min(chunks.length,start+length);
  if(end<chunks.length&&lines.length<rows-1){
   const wordSpace=chunks.lastIndexOf(' ',end);
   if(wordSpace>start+length*.65)end=wordSpace+1;
  }
  let value=chunks.slice(start,end).join('').trimEnd();
  if(lines.length===rows-1&&end<chunks.length)value=value.slice(0,-1)+'…';
  lines.push(xmlText(value));start=end;
 }
 return lines;
}

async function teaser(name:string,text:string[],presentation:boolean,image?:Buffer|null){
 const wide=!image;
 const heading=wrap(presentation&&text[0]?text[0]:name,wide?22:11,2);
 const body=wrap((presentation?text.slice(1):text).join(' · '),wide?34:17,5);
 const svg=Buffer.from(`<svg width="1200" height="675" viewBox="0 0 1200 675" xmlns="http://www.w3.org/2000/svg">
 <rect width="1200" height="675" fill="#edf3f5"/><rect width="20" height="675" fill="#276282"/>
 <g font-family="Microsoft YaHei, Noto Sans CJK SC, sans-serif" fill="#122f46">
 <text x="68" y="105" font-size="27" fill="#36667d">${presentation?'演示文稿':'活动资料'}</text>
 ${heading.map((line,i)=>`<text x="68" y="${188+i*64}" font-size="47" font-weight="700">${line}</text>`).join('')}
 ${body.map((line,i)=>`<text x="68" y="${206+heading.length*64+i*42}" font-size="29">${line}</text>`).join('')}
 </g></svg>`);
 const output=sharp(svg);
 if(image){
  const fitted=await sharp(image).resize({width:548,height:507,fit:'contain',background:'#f9fbfc'}).webp().toBuffer();
  output.composite([{input:fitted,left:596,top:84}]);
 }
 return output.webp({quality:83}).toBuffer();
}

export async function renderPosterImage(bytes:Buffer,format:string,title:string){
 if(bytes.length>maxPosterSourceBytes)return null;
 if(format==='photo')return rasterPreview(bytes);
 if(format==='pdf'){
  const page=await pdfCover(bytes);
  return page?rasterPreview(page):null;
 }
 if(format==='txt'||format==='md'){
  const text=bytes.subarray(0,2500).toString('utf8').trim();
  return text?teaser(title,[text],false):null;
 }
 if(format!=='pptx'&&format!=='docx')return null;
 const zip=await JSZip.loadAsync(bytes);
 if(Object.keys(zip.files).length>3500)return null;
 if(format==='pptx'){
  for(const name of ['docProps/thumbnail.jpeg','docProps/thumbnail.jpg','docProps/thumbnail.png']){
   const thumbnail=await entry(zip,name,3*1024**2).catch(()=>null);
   const image=thumbnail&&await rasterPreview(thumbnail).catch(()=>null);
   if(image)return image;
  }
  const slide=await slideContents(zip);
  return slide?teaser(title,slide.text,true,slide.image):null;
 }
 const xml=await entry(zip,'word/document.xml',maxMarkup);
 if(!xml)return null;
 const text=readableParagraphs(xml,wordNamespace);
 return text.length?teaser(title,text,false):null;
}
