'use client';
import {tenantPath} from '@/lib/tenant-path';

import {useEffect,useState} from 'react';
import {api} from '@/lib/api';
export function SharedResource({kind,token}:{kind:'documents'|'assets';token:string}){
 const [error,setError]=useState('');useEffect(()=>{let live=true;api<{id:string}>('public/'+kind+'/'+token).then(row=>{if(live)location.replace(tenantPath('/'+kind+'/'+row.id));}).catch(e=>{if(live)setError(e.message);});return()=>{live=false;};},[kind,token]);
 return <main className="public-form"><section className="public-form-card"><h1>共享{kind==='documents'?'文档':'文件'}</h1>{error?<><p className="error-box">{error}</p><a href={tenantPath('/login?next='+encodeURIComponent('/public/'+kind+'/'+token))}>登录后访问</a></>:<p>正在检查访问权限…</p>}</section></main>;
}
