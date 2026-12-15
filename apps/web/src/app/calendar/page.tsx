'use client';
import {api} from '@/lib/api';
import {useEffect,useState} from 'react';
import {Shell} from '@/components/shell';
import {MonthCalendar} from '@/components/month-calendar';
export default function CalendarPage(){const [calendar,setCalendar]=useState<any>({dated:[],pending:[]}),[error,setError]=useState('');useEffect(()=>{let live=true;api('calendar').then(d=>{if(live)setCalendar(d);}).catch(e=>{if(live)setError(e.message);});return()=>{live=false;};},[]);return <Shell title="日历">{error&&<p className="error-box">{error}</p>}<MonthCalendar calendar={calendar}/></Shell>;}
