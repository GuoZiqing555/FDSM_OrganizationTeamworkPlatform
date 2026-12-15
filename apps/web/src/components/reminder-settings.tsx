'use client';

import {useEffect,useState} from 'react';
import {api,patch} from '@/lib/api';

const rules=[
 ['event_approaching','活动开始提醒','活动前一周、前一天及当天'],
 ['key_deadline','关键事项未准备提醒','活动临近时，提醒检查仍待办的地点、保卫处审批、主持人和具体时间'],
 ['event_followup','活动结束提醒','提醒负责人跟进仍待办的照片、推送、场记和通讯稿'],
 ['push_deadline','推送截止提醒','截止前两天、前一天及当天'],
] as const;
type Settings={version:number;rules:Record<typeof rules[number][0],boolean>};
type Delivery={channel:string;channel_name:string;notification_id:string;kind:string;display_name:string;state:string;provider_code:string|null;changed_at:string};
const states:Record<string,string>={pending:'排队中',sending:'发送中',accepted:'渠道已受理',delivered:'已送达',skipped:'已跳过',failed:'发送失败',uncertain:'结果待确认'};
const kinds:Record<string,string>={assignment:'负责人变更',review_pending:'待审核',review_result:'审核结果',reminder:'任务处理提醒',...Object.fromEntries(rules.map(([key,name])=>[key,name]))};

export function ReminderSettings(){
 const [settings,setSettings]=useState<Settings>(),[deliveries,setDeliveries]=useState<Delivery[]>();
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[deliveryError,setDeliveryError]=useState('');
 const loadDeliveries=()=>api<Delivery[]>('admin/notification-deliveries').then(value=>{setDeliveries(value);setDeliveryError('');}).catch(e=>setDeliveryError(e.message));
 useEffect(()=>{
  void api<Settings>('admin/reminders').then(setSettings).catch(e=>setError(e.message));
  void loadDeliveries();
 },[]);
 async function toggle(key:typeof rules[number][0],checked:boolean){
  if(!settings||busy)return;
  setBusy(true);setError('');
  try{setSettings(await patch<Settings>('admin/reminders',{version:settings.version,rules:{...settings.rules,[key]:checked}}));}
  catch(e:any){
   setError(e.message);
   if(e.status===409)await api<Settings>('admin/reminders').then(setSettings).catch(()=>{});
  }finally{setBusy(false);}
 }
 return <div className="reminder-settings">
  <section className="panel">
   <h2>自动提醒</h2>
   {error&&<p className="error-box" role="alert">{error}</p>}
   {!settings&&!error&&<p className="muted">正在读取提醒开关…</p>}
   {settings&&rules.map(([key,label,description])=><label className="reminder-rule" key={key}>
    <span><strong>{label}</strong><small>{description}</small></span>
    <input type="checkbox" role="switch" aria-label={label} checked={settings.rules[key]} disabled={busy} onChange={event=>void toggle(key,event.target.checked)}/>
   </label>)}
  </section>
  <section className="panel">
   <div className="panel-head"><h2>最近通知投递</h2><button className="btn btn-quiet" onClick={()=>void loadDeliveries()}>刷新</button></div>
   {deliveryError&&<p className="error-box" role="alert">{deliveryError}</p>}
    {deliveries&&(deliveries.length?<div className="event-table-scroll"><table className="reminder-delivery-table"><thead><tr><th>通知渠道</th><th>接收人</th><th>提醒</th><th>状态</th><th>更新时间</th></tr></thead><tbody>
    {deliveries.map(item=><tr key={item.notification_id+':'+item.channel}><td>{item.channel_name}</td><td>{item.display_name}</td><td>{kinds[item.kind]||'提醒'}</td>
     <td><span className={`wechat-delivery-state is-${item.state}`}>{states[item.state]||item.state}</span>{item.provider_code&&['failed','uncertain'].includes(item.state)&&<small>{item.provider_code}</small>}</td>
     <td>{new Date(item.changed_at).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})}</td></tr>)}
    </tbody></table></div>:<p className="muted">暂无发送记录</p>)}
  </section>
 </div>;
}
