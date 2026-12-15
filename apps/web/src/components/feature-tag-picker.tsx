'use client';
import {Check,Plus} from 'lucide-react';
import {FEATURE_TAGS} from '@/lib/identities';

export function FeatureTagPicker({value,onChange,disabled=false}:{value:string[];onChange:(tags:string[])=>void;disabled?:boolean}){
 return <ChoiceChips choices={[...new Set([...FEATURE_TAGS,...value])].map(name=>({id:name,name}))} label="特色标签" value={value} onChange={onChange} disabled={disabled}/>;
}

export function ChoiceChips({choices,label,value,onChange,disabled=false}:{choices:{id:string;name:string}[];label:string;value:string[];onChange:(value:string[])=>void;disabled?:boolean}){
 return <div className="feature-tag-picker" role="group" aria-label={label}>
  {choices.map(({id,name})=>{
   const checked=value.includes(id);
   const Icon=checked?Check:Plus;
   return <button type="button" key={id} aria-pressed={checked} disabled={disabled}
    onClick={()=>onChange(checked?value.filter(item=>item!==id):[...value,id])}>
    <Icon size={13} aria-hidden="true"/>{name}
   </button>;
  })}
 </div>;
}
