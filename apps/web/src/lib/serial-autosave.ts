/** Coalesce overlapping flushes; drain edits made while a request is pending. */
export function createSerialAutosave<T>(options:{
  read:()=>T;
  dirty:()=>boolean;
  valid:(value:T)=>boolean;
  persist:(value:T)=>Promise<void>;
}){
  let pending:Promise<boolean>|null=null;
  return function flush():Promise<boolean>{
    if(pending)return pending;
    const drain=async()=>{
      while(options.dirty()){
        const snapshot=options.read();
        if(!options.valid(snapshot))return false;
        await options.persist(snapshot);
      }
      return true;
    };
    pending=drain().finally(()=>{pending=null;});
    return pending;
  };
}
