 'use client';
import {useEffect,useState} from 'react';
import {useParams,useRouter} from '@/lib/tenant-navigation';
import {api} from '@/lib/api';
import {taskHref} from '@/lib/workspace';
export default function TaskRedirect(){const {id}=useParams<{id:string}>(),router=useRouter();const [error,setError]=useState('');useEffect(()=>{api(`tasks/${id}`).then(t=>router.replace(taskHref(t))).catch(e=>setError(e.message));},[id]);return <p>{error||'正在打开任务所属活动…'}</p>;}
