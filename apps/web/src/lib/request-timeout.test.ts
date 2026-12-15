import {afterEach,expect,it,vi} from 'vitest';
import {withRequestTimeout} from './request-timeout';

afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();});

it.each([true,false])('cancels and cleans up when AbortSignal.any is absent, timeout available = %s',async hasTimeout=>{
 vi.useFakeTimers();
 vi.stubGlobal('AbortSignal',{timeout:hasTimeout?AbortSignal.timeout:undefined});
 const parent=new AbortController();
 const remove=vi.spyOn(parent.signal,'removeEventListener');
 const wait=(signal:AbortSignal)=>new Promise<DOMException>(resolve=>{
  if(signal.aborted)resolve(signal.reason);
  else signal.addEventListener('abort',()=>resolve(signal.reason),{once:true});
 });
 await expect(withRequestTimeout(50,async()=>42,parent.signal)).resolves.toBe(42);
 expect(remove).toHaveBeenCalledTimes(1);
 expect(vi.getTimerCount()).toBe(0);
 const timed=withRequestTimeout(50,wait,parent.signal);
 await vi.advanceTimersByTimeAsync(50);
 expect((await timed).name).toBe('TimeoutError');
 expect(parent.signal.aborted).toBe(false);
 const pending=withRequestTimeout(50,wait,parent.signal);
 parent.abort();
 expect((await pending).name).toBe('AbortError');
 expect((await withRequestTimeout(50,wait,parent.signal)).name).toBe('AbortError');
 expect(vi.getTimerCount()).toBe(0);
});
