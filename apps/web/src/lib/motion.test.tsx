import {cleanup,fireEvent,render} from '@testing-library/react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {allowMovement,useOrganizationMotion,observeMotionInput,useStepMotion,useTabMotion,useMotionSurface} from './motion';
import {useState} from 'react';

const root=document.documentElement;
const animate=vi.fn((_frames:Keyframe[],_options:KeyframeAnimationOptions)=>({cancel:vi.fn(),addEventListener:vi.fn()}));
const original=Object.getOwnPropertyDescriptor(Element.prototype,'animate');
let stop:()=>void;
let reduce=false;
beforeEach(()=>{
 reduce=false;
 vi.stubGlobal('matchMedia',()=>({matches:reduce}));
 Object.defineProperty(Element.prototype,'animate',{value:animate,configurable:true});
 root.dataset.motion='on';
 root.style.cssText='--motion-popover:180ms;--motion-out:ease-out;--motion-reorder:180ms;--motion-dialog-exit:180ms';
 stop=observeMotionInput();
 fireEvent.pointerDown(document);
});
afterEach(()=>{
 cleanup();
 stop();
 root.removeAttribute('style');
 delete root.dataset.motion;
 if(original)Object.defineProperty(Element.prototype,'animate',original);
 else Reflect.deleteProperty(Element.prototype,'animate');
 vi.unstubAllGlobals();
 vi.restoreAllMocks();
 vi.useRealTimers();
 animate.mockClear();
});

function Step({index}:{index:number}){
 const ref=useStepMotion<HTMLDivElement>(index);
 return <div ref={ref}>{index}</div>;
}
it('skips initial render and unchanged steps, retargets a running transition and cancels on keyboard input',()=>{
 const {rerender,container}=render(<Step index={1}/>);
 rerender(<Step index={1}/>);
 expect(animate).not.toHaveBeenCalled();
 rerender(<Step index={0}/>);
 expect(animate.mock.calls[0][0][0].translate).toBe('-12px 0');
 const el=container.firstElementChild as HTMLElement;
 el.style.translate='-3px';
 el.style.opacity='0.9';
 rerender(<Step index={2}/>);
 expect(animate.mock.results[0].value.cancel).toHaveBeenCalledOnce();
 expect(animate.mock.calls[1][0][0]).toEqual({translate:'-3px',opacity:'0.9'});
 fireEvent.keyDown(document,{key:'Enter'});
 expect(animate.mock.results[1].value.cancel).toHaveBeenCalledOnce();
 rerender(<Step index={3}/>);
 fireEvent.pointerDown(document);
 root.dataset.motion='off';
 rerender(<Step index={4}/>);
 expect(animate).toHaveBeenCalledTimes(2);
});
it('limits reduced motion to an opacity change',()=>{
 reduce=true;
 const {rerender}=render(<Step index={1}/>);
 rerender(<Step index={2}/>);
 expect(animate.mock.calls[0][0]).toEqual([{opacity:.62},{opacity:1}]);
});

function Tabs(){
 const [index,setIndex]=useState(0);
 const {tabs,capture}=useTabMotion(index);
 return <div ref={tabs}>
  <button onClick={()=>{capture();setIndex(index?0:1);}}>switch</button>
  <i key={index} data-motion-key="active-tab" data-index={index} className="motion-underline"/>
 </div>;
}
it('matches the new marker to the previous tab position and width across remounts',()=>{
 vi.spyOn(Element.prototype,'getBoundingClientRect').mockImplementation(function(this:HTMLElement){
  return this.dataset.index==='0'?new DOMRect(20,20,60,2):new DOMRect(110,20,90,2);
 });
 const {getByRole}=render(<Tabs/>);
 fireEvent.click(getByRole('button'),{detail:1});
 expect(animate.mock.calls[0][0][0]).toEqual({translate:'-90px 0px',scale:(60/90)+' 1'});
 fireEvent.click(getByRole('button'),{detail:0});
 expect(animate).toHaveBeenCalledOnce();
});

function Surface(){
 const {open,showPanel,setOpen}=useMotionSurface(true,true,'--motion-dialog-exit');
 return <><button onClick={()=>setOpen(v=>!v)}>switch</button>{showPanel&&<aside inert={!open} hidden={!open}/>}</>;
}
it('closes immediately for interaction and cancels stale removal on reopen',()=>{
 vi.useFakeTimers();
 vi.stubGlobal('CSS',{supports:()=>true});
 const {getByRole,container}=render(<Surface/>);
 const trigger=getByRole('button');
 fireEvent.click(trigger,{detail:1});
 expect(container.querySelector('aside')?.hasAttribute('inert')).toBe(true);
 fireEvent.click(trigger,{detail:1});
 vi.advanceTimersByTime(300);
 expect(container.querySelector('aside')?.hidden).toBe(false);
 fireEvent.click(trigger,{detail:0});
 expect(container.querySelector('aside')).toBeNull();
});

it('switches the shared animation policy live, cancels running transitions and skips retention in subtle mode',()=>{
 vi.stubGlobal('CSS',{supports:()=>true});
 stop();
 function Demo({level,index}:{level:'full'|'standard'|'subtle'|'off';index:number}){
  useOrganizationMotion(level);
  return <><Surface/><Step index={index}/></>;
 }
 const {getByRole,container,rerender}=render(<Demo level="full" index={0}/>);
 expect(root.dataset.motion).toBe('on');
 expect(root.dataset.motionLevel).toBe('full');
 fireEvent.pointerDown(document);
 rerender(<Demo level="full" index={1}/>);
 expect(animate).toHaveBeenCalledOnce();
 rerender(<Demo level="subtle" index={1}/>);
 expect(animate.mock.results[0].value.cancel).toHaveBeenCalled();
 expect(allowMovement()).toBe(false);
 fireEvent.click(getByRole('button'),{detail:1});
 expect(container.querySelector('aside')).toBeNull();
 rerender(<Demo level="subtle" index={2}/>);
 expect(animate).toHaveBeenCalledOnce();
 rerender(<Demo level="standard" index={2}/>);
 expect(allowMovement()).toBe(true);
 rerender(<Demo level="off" index={2}/>);
 expect(root.dataset.motion).toBe('off');
 expect(allowMovement()).toBe(false);
});

it('keeps pointer feedback for the synthetic control click forwarded by a label',()=>{
 const view=render(<label>标准<input type="radio"/></label>);
 fireEvent.click(view.container.querySelector('label')!,{detail:1});
 expect(root.dataset.motionInput).toBe('pointer');
 fireEvent.keyDown(view.container,{key:'Tab'});
 expect(root.dataset.motionInput).toBe('keyboard');
});
