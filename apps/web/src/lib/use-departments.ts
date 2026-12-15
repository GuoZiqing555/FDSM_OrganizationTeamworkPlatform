'use client';
import {useEffect,useState} from 'react';
import {api} from './api';
type Department={id:string;name:string;positions?:string[]};
export function useDepartmentOptions(term?:{semester_year:number;semester_season:string}){
 const [rows,setRows]=useState<Department[]>([]),year=term?.semester_year,season=term?.semester_season;
 useEffect(()=>{
  let request:AbortController|undefined;
  const load=()=>{
   request?.abort();
   const job=new AbortController();request=job;
   const path=year&&season?'departments?semester_year='+year+'&semester_season='+season:'departments';
   void api<Department[]>(path,{signal:job.signal}).then(data=>{if(!job.signal.aborted)setRows(data);}).catch(()=>{});
  };
  load();window.addEventListener('focus',load);window.addEventListener('departments-changed',load);
  return()=>{request?.abort();window.removeEventListener('focus',load);window.removeEventListener('departments-changed',load);};
 },[year,season]);
 return rows;
}
export function useDepartments(){
 return useDepartmentOptions().map(row=>row.name);
}
