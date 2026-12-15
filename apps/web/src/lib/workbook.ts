import * as Y from 'yjs';
const cellMaps=new Set(['cells','bold','relations','alignments','verticalAlignments','fontSizes']);
export function worksheetIds(doc:Y.Doc):string[]{return ['Sheet1',...new Set(doc.getArray<string>('sheetTabs').toArray().filter(id=>typeof id==='string'&&id!=='Sheet1'&&/^[\w-]{1,80}$/.test(id)))];}
// A local view over one collaborative document; switching tabs never changes other editors.
export function worksheet(doc:Y.Doc,id:string):Y.Doc{
 const prefix=id==='Sheet1'?'':id+'|';
 return new Proxy(doc,{get(target,prop){
  if(prop==='getText')return (key:string)=>target.getText(key.startsWith('cell:')?'cell:'+prefix+key.slice(5):prefix+key);
  if(prop==='getMap')return (name:string)=>{
   if(!cellMaps.has(name))return target.getMap(prefix+name);
   const map=target.getMap(name),entries=()=>[...map.entries()].filter(([k])=>prefix?k.startsWith(prefix):!k.includes('|')).map(([k,v])=>[prefix?k.slice(prefix.length):k,v] as [string,any]);
   return new Proxy(map,{get(m,p){if(p==='get')return (k:string)=>m.get(prefix+k);if(p==='set')return (k:string,v:any)=>m.set(prefix+k,v);if(p==='delete')return (k:string)=>m.delete(prefix+k);if(p==='has')return (k:string)=>m.has(prefix+k);if(p==='size')return entries().length;if(p==='entries'||p===Symbol.iterator)return ()=>entries()[Symbol.iterator]();if(p==='keys')return ()=>entries().map(([k])=>k)[Symbol.iterator]();if(p==='values')return ()=>entries().map(([,v])=>v)[Symbol.iterator]();if(p==='clear')return ()=>target.transact(()=>entries().forEach(([k])=>m.delete(prefix+k)));if(p==='forEach')return (fn:any)=>entries().forEach(([k,v])=>fn(v,k));const value=Reflect.get(m,p,m);return typeof value==='function'?value.bind(m):value;}});
  };
  if(prop==='share'){const result=new Map();target.share.forEach((value,key)=>{if(key.startsWith('cell:'+prefix)&&!key.slice(5+prefix.length).includes('|'))result.set('cell:'+key.slice(5+prefix.length),value);});return result;}
  const value=Reflect.get(target,prop,target);return typeof value==='function'?value.bind(target):value;
 }});
}
