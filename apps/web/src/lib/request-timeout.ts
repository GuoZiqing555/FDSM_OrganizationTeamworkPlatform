// Older WebViews have AbortController but may lack either AbortSignal helper.
// Keep cancellation scoped to one operation and release the listener after every poll.
export async function withRequestTimeout<T>(ms:number,run:(signal:AbortSignal)=>Promise<T>,parent?:AbortSignal):Promise<T>{
 if(typeof AbortSignal.timeout==='function'&&(!parent||typeof AbortSignal.any==='function')){
  const timer=AbortSignal.timeout(ms);
  return run(parent?AbortSignal.any([parent,timer]):timer);
 }
 const controller=new AbortController();
 const cancel=()=>controller.abort(parent?.reason);
 if(parent?.aborted)cancel();
 else parent?.addEventListener('abort',cancel,{once:true});
 const timer=setTimeout(()=>controller.abort(new DOMException('请求超时','TimeoutError')),ms);
 try{return await run(controller.signal);}
 finally{
  clearTimeout(timer);
  parent?.removeEventListener('abort',cancel);
 }
}
