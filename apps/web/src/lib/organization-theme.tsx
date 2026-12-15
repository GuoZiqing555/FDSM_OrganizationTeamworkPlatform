'use client';

import {createContext,useContext,useLayoutEffect,useMemo,useState,type ReactNode} from 'react';
import {useOrganizationMotion} from './motion';
import {mix,resolveTheme,type Appearance} from '../../../../packages/organization-assembly/theme.cjs';
import {styles} from '../../../../packages/organization-assembly/styles.cjs';
import {memberAppearance} from './appearance-assembly';
import {useOrganizationRuntime} from './organization-runtime';
import {usePathname} from './tenant-navigation';

const Preview=createContext<(value:Appearance|null)=>void>(()=>{});
export const useThemePreview=()=>useContext(Preview);

export function themeFor(value?:Pick<Appearance,'style'|'colors'>){
 const id=value&&Object.hasOwn(styles,value.style)?value.style:'classic';
 const profile=styles[id];
 return {id,...resolveTheme({...profile.colors,...value?.colors}),tokens:profile.tokens};
}

export function ThemeProvider({children}:{children:ReactNode}){
 const {snapshot}=useOrganizationRuntime();
 useLayoutEffect(()=>{
  if(globalThis.CSS?.supports?.('height','100dvh'))return;
  const sync=()=>document.documentElement.style.setProperty('--viewport-height','min(100vh, '+window.innerHeight+'px)');
  sync();
  window.addEventListener('resize',sync);
  return ()=>window.removeEventListener('resize',sync);
 },[]);
 const login=usePathname()==='/login';
 const [preview,setPreview]=useState<Appearance|null>(null);
 const appearance=useMemo(()=>{
  if(login&&snapshot)return memberAppearance({...snapshot,personal_appearance:null});
  return preview??(snapshot&&memberAppearance(snapshot));
 },[login,preview,snapshot]);
 useOrganizationMotion(snapshot?.features.animations ? appearance?.motion_level??'full' : 'off');
 const theme=useMemo(()=>themeFor(appearance),[appearance]);
 useLayoutEffect(()=>{
  const root=document.documentElement;
  if(!globalThis.CSS?.supports?.('color','color-mix(in srgb, black, white)')){
   const {primary,card,cardText,text,muted}=theme.colors;
   root.style.setProperty('--phone-blend',mix(card,primary,.09));
   root.style.setProperty('--phone-day-end',mix(card,primary,.20));
   root.style.setProperty('--phone-divider',cardText+'1a');
   root.style.setProperty('--phone-shadow',text+'0a');
   root.style.setProperty('--phone-grip-color',muted+'5c');
   root.style.setProperty('--phone-sheet-line',text+'1f');
   root.style.setProperty('--phone-selected',primary+'14');
   root.style.setProperty('--hover-tint',primary+(theme.scheme==='dark'?'29':'26'));
  }
  root.dataset.organizationTheme='on';
  root.dataset.organizationScheme=theme.scheme;
  root.dataset.organizationStyle=theme.id;
  for(const [key,color] of Object.entries(theme.colors))root.style.setProperty('--org-'+key,color);
  for(const [key,value] of Object.entries(theme.tokens))root.style.setProperty('--design-'+key,value);
 },[theme]);
 return <Preview.Provider value={setPreview}>{children}</Preview.Provider>;
}
