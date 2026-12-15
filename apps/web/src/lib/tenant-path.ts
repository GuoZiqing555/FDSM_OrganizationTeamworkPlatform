const rootPaths='api admin ai assets calendar directory documents events announcement forms gallery images library login notifications organization people projects proposals public reports review-board settings share sharing tasks volunteers brand _next organizations'.split(' ');
export const tenantPrefix=new RegExp('^/(?!('+rootPaths.join('|')+')(?=/|$))[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?=/|$)');
export const guestRoute=/^\/(?:login\/?$|public\/|forms\/|share\/activities\/|(?:documents|assets)\/[^/]+\/?$)/;

export function tenantBase(pathname=typeof location==='undefined'?'':location.pathname){
 return pathname.match(tenantPrefix)?.[0]??'';
}
export function tenantPath(value:string,base=tenantBase()){
 if(!base||!value.startsWith('/')||value.startsWith('//')||value.includes('\\')||
   value===base||value.startsWith(base+'/')||value.startsWith(base+'?'))return value;
 return base+value;
}
export function tenantPathname(value:string){
 const base=tenantBase(value);
 return value.slice(base.length)||'/';
}
export function tenantAbsolute(value:string,site?:string){
 if(site){
  const url=new URL(site);
  return new URL(tenantPath(value,url.pathname.replace(/\/$/,'')),url.origin).href;
 }
 return new URL(tenantPath(value),location.origin).href;
}
export const tenantKey=(key:string)=>{
 const base=tenantBase();
 return base?base.slice(1)+':'+key:key;
};

function scopedStorage(kind:'localStorage'|'sessionStorage'){
 return {
  getItem:(key:string)=>window[kind].getItem(tenantKey(key)),
  setItem:(key:string,value:string)=>window[kind].setItem(tenantKey(key),value),
  removeItem:(key:string)=>window[kind].removeItem(tenantKey(key)),
 };
}
export const tenantLocalStorage=scopedStorage('localStorage');
export const tenantSessionStorage=scopedStorage('sessionStorage');
export function tenantFetch(input:RequestInfo|URL,init?:RequestInit){
 return fetch(typeof input==='string'?tenantPath(input):input,init);
}
