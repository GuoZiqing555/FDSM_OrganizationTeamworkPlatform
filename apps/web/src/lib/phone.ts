'use client';
import {createContext,useSyncExternalStore} from 'react';

// Use the touch layout on compact screens. A narrow desktop window retains the existing UI.
const query='(pointer: coarse) and (max-width: 600px), (pointer: coarse) and (max-height: 500px) and (max-width: 960px)';
const match=()=>typeof window==='undefined'?undefined:window.matchMedia?.(query);
function subscribe(update:()=>void){
 const media=match();
 if(!media)return ()=>{};
 media.addEventListener('change',update);
 return ()=>media.removeEventListener('change',update);
}
export const usePhone=()=>useSyncExternalStore(subscribe,()=>!!match()?.matches,()=>false);

// Only controls inside the touch shell participate. Shared editors and public views opt out.
export const PhoneShell=createContext(false);
