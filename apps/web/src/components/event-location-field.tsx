import {useId} from 'react';

export function locationSpec(value:string,tentative:boolean){
 const text=value.trim();
 return {value:text||null,certainty:!text?'unknown':tentative?'tentative':'confirmed'};
}

export function EventLocationField({value,tentative,change,disabled=false,label='地点'}:{
 value:string;tentative:boolean;change:(value:string,tentative:boolean)=>void;disabled?:boolean;label?:string;
}){
 const id=useId();
 return <div className="event-field location-field">
  <div className="event-field-title"><label htmlFor={id}>{label}</label>
   <label className="event-certainty"><input type="checkbox" aria-label="地点暂定" checked={tentative} disabled={disabled} onChange={e=>change(value,e.target.checked)}/>暂定</label>
  </div>
  <input id={id} value={value} maxLength={300} disabled={disabled} onChange={e=>change(e.target.value,tentative)} placeholder="地点待定"/>
 </div>;
}
