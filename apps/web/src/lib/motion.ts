import type {MotionLevel} from '../../../../packages/organization-assembly/theme.cjs';
import {useCallback,useLayoutEffect,useRef,useState} from 'react';

export const reducedMotionQuery='(prefers-reduced-motion: reduce)';

const active=new Map<Element,Animation>();

/** CSS transitions, Web Animations and retained surfaces share one organization policy. */
export function useOrganizationMotion(level:MotionLevel){
 useLayoutEffect(observeMotionInput,[]);
 useLayoutEffect(()=>{
  const root=document.documentElement;
  cancelMotion();
  root.dataset.motionLevel=level;
  root.dataset.motion=level==='off'?'off':'on';
 },[level]);
}

function surfacesEnabled(){
 const {motion,motionLevel}=document.documentElement.dataset;
 return motion==='on'&&motionLevel!=='subtle';
}

export function allowMovement(){
 return typeof document!=='undefined'&&surfacesEnabled()&&
  !window.matchMedia?.(reducedMotionQuery)?.matches;
}

export function cancelMotion(element?:Element){
 if(element){active.get(element)?.cancel();active.delete(element);return;}
 for(const animation of active.values())animation.cancel();
 active.clear();
}

export function observeMotionInput(){
 const root=document.documentElement;
 const key=()=>{
  if(root.dataset.motionInput==='keyboard')return;
  root.dataset.motionInput='keyboard';
  cancelMotion();
 };
 const pointer=()=>{if(root.dataset.motionInput!=='pointer')root.dataset.motionInput='pointer';};
 // A label click can dispatch a second click with detail=0 on its input.
 // Preserve the pointer modality of the original activation only for that control.
 let forwarded:HTMLElement|null=null;
 const click=(event:MouseEvent)=>{
  const target=event.target;
  if(event.detail===0){
   if(target!==forwarded)key();
   forwarded=null;
   return;
  }
  pointer();
  const control=target instanceof Element?target.closest('label')?.control:null;
  forwarded=control&&target!==control?control:null;
  if(forwarded)setTimeout(()=>{forwarded=null;},0);
 };
 const preference=window.matchMedia?.(reducedMotionQuery);
 const preferenceChanged=()=>{if(preference?.matches)cancelMotion();};
 document.addEventListener('pointerdown',pointer,{capture:true,passive:true});
 document.addEventListener('keydown',key,true);
 document.addEventListener('click',click,true);
 preference?.addEventListener?.('change',preferenceChanged);
 return ()=>{
  document.removeEventListener('pointerdown',pointer,true);
  document.removeEventListener('keydown',key,true);
  document.removeEventListener('click',click,true);
  preference?.removeEventListener?.('change',preferenceChanged);
  delete root.dataset.motionInput;
  delete root.dataset.motionLevel;
  root.dataset.motion='off';
  cancelMotion();
 };
}

export function playMotion(element:Element,keyframes:Keyframe[],timing:KeyframeAnimationOptions){
 if(!element.animate||!surfacesEnabled()||document.documentElement.dataset.motionInput==='keyboard')return;
 cancelMotion(element);
 // Chromium before individual transform properties accepts these frames but ignores movement.
 if(globalThis.CSS?.supports&&!CSS.supports('translate','1px')){
  keyframes=keyframes.map(({translate,scale,...frame})=>{
   if(translate===undefined&&scale===undefined)return frame;
   const operations=[];
   if(translate&&translate!=='none')operations.push('translate('+String(translate).replace(/\s+/g,',')+')');
   if(scale&&scale!=='none')operations.push('scale('+String(scale).replace(/\s+/g,',')+')');
   return {...frame,transform:operations.join(' ')||'none'};
  });
 }
 const animation=element.animate(keyframes,timing);
 active.set(element,animation);
 const clean=()=>{if(active.get(element)===animation)active.delete(element);};
 animation.addEventListener('finish',clean,{once:true});
 animation.addEventListener('cancel',clean,{once:true});
}

function pointerMotion(){
 return surfacesEnabled()&&document.documentElement.dataset.motionInput==='pointer';
}

function timing(token:string){
 const styles=getComputedStyle(document.documentElement);
 const duration=parseFloat(styles.getPropertyValue(token));
 const easing=styles.getPropertyValue('--motion-out').trim();
 return duration&&easing?{duration,easing}:null;
}

/** Keep controls and focus in place. Interruptions continue from the visible frame. */
export function useStepMotion<T extends HTMLElement>(step:number){
 const ref=useRef<T>(null);
 const previous=useRef(step);
 useLayoutEffect(()=>{
  const direction=Math.sign(step-previous.current);
  previous.current=step;
  const node=ref.current;
  if(!node||!direction||!pointerMotion())return;
  const options=timing('--motion-popover');
  if(!options)return;
  const current=active.has(node)?getComputedStyle(node):null;
  const from:Keyframe={opacity:current?.opacity??.62};
  const to:Keyframe={opacity:1};
  if(allowMovement()){
   from.translate=current?.translate??(direction*12+'px 0');
   to.translate='none';
  }
  playMotion(node,[from,to],options);
 },[step]);
 useLayoutEffect(()=>{
  const node=ref.current;
  return ()=>{if(node)cancelMotion(node);};
 },[]);
 return ref;
}

/** Measure once around the committed layout change. Pointer tracking does not interpolate. */
export function useLayoutMotion<T extends HTMLElement>(selector:string,axis:'x'|'y'|'both'|'underline',version:unknown){
 const ref=useRef<T>(null);
 const before=useRef<{positions:Map<string|Element,DOMRect>;scrollX:number;scrollY:number}|null>(null);
 const played=useRef<Element[]>([]);
 const key=(node:Element)=>node.getAttribute('data-motion-key')||node;
 const capture=()=>{
  before.current=null;
  if(axis!=='underline'&&document.documentElement.dataset.motionLevel!=='full')return;
  if(!allowMovement()||!pointerMotion()||!ref.current)return;
  const positions=new Map<string|Element,DOMRect>();
  for(const node of ref.current.querySelectorAll(selector)){
   const rect=node.getBoundingClientRect();
   if(rect.bottom>0&&rect.top<window.innerHeight)positions.set(key(node),rect);
   if(positions.size>=24)break;
  }
  before.current={positions,scrollX:window.scrollX,scrollY:window.scrollY};
 };
 useLayoutEffect(()=>{
  const captured=before.current;
  if(!captured)return;
  const {positions,scrollX,scrollY}=captured;
  before.current=null;
  played.current.forEach(cancelMotion);
  played.current=[];
  if(!positions.size||!allowMovement()||!pointerMotion()||!ref.current)return;
  const options=timing(axis==='both'?'--motion-reflow':'--motion-reorder');
  if(!options)return;
  const changes=[];
  for(const node of ref.current.querySelectorAll(selector)){
   const previous=positions.get(key(node));
   if(!previous)continue;
   const bounds=node.getBoundingClientRect();
   if(bounds.bottom<=0||bounds.top>=window.innerHeight||!bounds.width)continue;
   const x=axis==='y'?0:previous.left-bounds.left+scrollX-window.scrollX;
   const y=axis==='x'||axis==='underline'?0:previous.top-bounds.top+scrollY-window.scrollY;
   const scale=axis==='underline'?previous.width/bounds.width:1;
   if(Math.hypot(x,y)>=1||Math.abs(scale-1)>.01)changes.push({node,x,y,scale});
  }
  for(const {node,x,y,scale} of changes){
   const from:Keyframe={translate:x+'px '+y+'px'};
   if(scale!==1)from.scale=scale+' 1';
   playMotion(node,[from,{translate:'none',...(scale!==1?{scale:'none'}:{})}],options);
   played.current.push(node);
  }
 },[version,axis,selector]);
 useLayoutEffect(()=>()=>played.current.forEach(cancelMotion),[]);
 return {ref,capture};
}

export function useTabMotion(index:number){
 const marker=useLayoutMotion<HTMLDivElement>('.motion-underline','underline',index);
 const content=useStepMotion<HTMLDivElement>(index);
 return {tabs:marker.ref,content,capture:marker.capture};
}

function canRetainSurface(enabled:boolean){
 return enabled&&pointerMotion()&&
  window.CSS?.supports('transition-behavior','allow-discrete');
}

/** Keep the latest selection mounted for its inert visual exit. */
export function useRetainedSurface<T>(selection:T|null,enabled:boolean,durationToken:string){
 const [retained,setRetained]=useState(selection);
 useLayoutEffect(()=>{
  if(selection!==null){setRetained(selection);return;}
  if(retained===null)return;
  if(!canRetainSurface(enabled)){setRetained(null);return;}
  const duration=parseFloat(getComputedStyle(document.documentElement).getPropertyValue(durationToken))||0;
  const timer=window.setTimeout(()=>setRetained(null),duration+32);
  return()=>window.clearTimeout(timer);
 },[selection,retained,enabled,durationToken]);
 return selection??(enabled?retained:null);
}

/** Preserve the visual exit of an already closed, inert surface. */
export function useMotionSurface(initiallyOpen:boolean,enabled:boolean,durationToken:string){
 const [phase,setPhase]=useState<'open'|'closing'|'closed'>(initiallyOpen?'open':'closed');
 const setOpen=useCallback((value:boolean|((open:boolean)=>boolean))=>{
  const retain=canRetainSurface(enabled);
  setPhase(previous=>{
   const next=typeof value==='function'?value(previous==='open'):value;
   if(next)return 'open';
   return retain&&previous!=='closed'?'closing':'closed';
  });
 },[enabled]);
 useLayoutEffect(()=>{
  if(phase!=='closing')return;
  if(!canRetainSurface(enabled)){
   setPhase('closed');
   return;
  }
  const duration=parseFloat(getComputedStyle(document.documentElement).getPropertyValue(durationToken))||0;
  const timer=window.setTimeout(()=>setPhase('closed'),duration+32);
  return()=>window.clearTimeout(timer);
 },[phase,enabled,durationToken]);
 return {open:phase==='open',showPanel:phase!=='closed',setOpen};
}
