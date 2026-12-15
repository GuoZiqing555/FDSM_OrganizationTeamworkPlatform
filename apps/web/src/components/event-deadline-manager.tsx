'use client';
import {useEffect,useMemo,useRef,useState,type PointerEvent} from 'react';
import {Lightbulb,LockKeyhole,RotateCcw} from 'lucide-react';
import {api,patch} from '@/lib/api';
import {Overlay} from './workspace-ui';
import {dayMs,parseDay,isoDay,daysBetween,dayLabel,fullDayLabel,relativeDeadline,mondayTicks,weeklyRange} from '@/lib/deadline-timeline';
import {useSharedWorkspace} from '@/lib/shared-workspace';
import {cancelMotion,useLayoutMotion} from '@/lib/motion';

type Row={id:string;title:string;version:number;date:string|null;recommended_date:string|null;manual:boolean;reason:string;certainty:string};
type Data={event_id:string;event_name:string;event_version:number;today:string;event_date:string|null;event_end_date?:string|null;rows:Row[]};
type Change={date:string;source:'manual'|'recommendation'};
type Draft=Record<string,Change>;
const parse=parseDay,iso=isoDay;

export function EventDeadlineManager({eventId,close,changed}:{eventId:string;close:()=>void;changed:()=>Promise<void>}){
 const shared=useSharedWorkspace();
 const [data,setData]=useState<Data|null>(null),[draft,setDraft]=useState<Draft>({});
 const [redundancy,setRedundancy]=useState(50),[appliedRedundancy,setAppliedRedundancy]=useState(50);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[reload,setReload]=useState(0);
 const [dragPreview,setDragPreview]=useState<{id:string;date:string}|null>(null);
 const draftRef=useRef(draft),lock=useRef(false);
 const scaleRef=useRef<HTMLDivElement>(null),[labelStride,setLabelStride]=useState(1);
 const drag=useRef<{row:Row;rect:DOMRect;days:number;today:number;pointer:number;lastDate?:string;before?:Change}|null>(null);
 const markers=useLayoutMotion<HTMLDivElement>('.deadline-dot.new','x',draft);
 const update=(value:Draft)=>{draftRef.current=value;setDraft(value);};
 useEffect(()=>{
  let live=true;
  setError('');
  (shared?shared.deadlines<Data>(eventId):api<Data>(`events/${eventId}/deadlines`)).then(result=>{if(live)setData(result);}).catch(e=>{if(live)setError(e.message);});
  return()=>{live=false;};
 },[eventId,reload,shared]);

 const days=useMemo(()=>{
  if(!data)return 30;
  if(drag.current)return drag.current.days;
  return weeklyRange(data.today,[data.event_date,data.event_end_date,...data.rows.flatMap(row=>[row.date,row.recommended_date]),...Object.values(draft).map(change=>change.date)]);
 },[data,draft,dragPreview]);
 const pos=(date:string|null)=>!data||!date?0:Math.max(0,Math.min(100,(parse(date)-parse(data.today))/dayMs/days*100));
 const ticks=useMemo(()=>{
  return data?mondayTicks(data.today,days):[];
 },[days,data?.today]);
 useEffect(()=>{
  const scale=scaleRef.current;if(!scale)return;
  const measure=()=>{if(scale.clientWidth)setLabelStride(Math.max(1,Math.ceil(days*58/7/scale.clientWidth)));};
  measure();if(typeof ResizeObserver==='undefined')return;
  const observer=new ResizeObserver(measure);observer.observe(scale);return()=>observer.disconnect();
 },[days,data]);
 const edit=(row:Row,date:string)=>{if(!lock.current)update({...draftRef.current,[row.id]:{date,source:'manual'}});};

 async function save(){
  if(lock.current||!data||!Object.keys(draftRef.current).length)return;
  lock.current=true;setBusy(true);setError('');
  try{
   const update={
    expected_event_version:data.event_version,redundancy:appliedRedundancy,
    items:Object.entries(draftRef.current).map(([id,change])=>({id,expected_version:data.rows.find(row=>row.id===id)!.version,...change})),
   };
   if(shared)await shared.saveDeadlines(eventId,update);else await patch(`events/${eventId}/deadlines`,update);
  }catch(e:any){setError(e.message+'；调整已保留。');lock.current=false;setBusy(false);return;}
  update({});
  try{await changed();}finally{lock.current=false;setBusy(false);close();}
 }
 async function recommend(animate:boolean){
  if(lock.current||!data)return;
  lock.current=true;setBusy(true);setError('');
  try{
   const result=await (shared?shared.deadlines<Data>(eventId,redundancy):api<Data>(`events/${eventId}/deadlines?redundancy=${redundancy}`)),next={...draftRef.current};
   if(result.event_version!==data.event_version||result.rows.length!==data.rows.length||result.rows.some(row=>data.rows.find(old=>old.id===row.id)?.version!==row.version))throw new Error('活动或任务已更新，请重新打开后调整');
   for(const row of result.rows){
    if(row.manual||next[row.id]?.source==='manual')continue;
    if(row.recommended_date&&row.recommended_date!==row.date)next[row.id]={date:row.recommended_date,source:'recommendation'};
    else delete next[row.id];
   }
   if(animate)markers.capture();
   setData(result);setAppliedRedundancy(redundancy);update(next);
  }catch(e:any){setError(e.message);}finally{lock.current=false;setBusy(false);}
 }
 function startDrag(e:PointerEvent,row:Row){
  if(e.button!==0||lock.current||!data||drag.current)return;
  e.preventDefault();
  cancelMotion(e.currentTarget);
  const rect=(e.currentTarget.parentElement as HTMLElement).getBoundingClientRect();
  if(!rect.width)return;
  drag.current={row,rect,days,today:parse(data.today),pointer:e.pointerId,before:draftRef.current[row.id]};
  setDragPreview({id:row.id,date:draftRef.current[row.id]?.date||row.date||data.today});
  e.currentTarget.setPointerCapture?.(e.pointerId);
 }
 function movePointer(e:PointerEvent){
  const current=drag.current;
  if(!current||current.pointer!==e.pointerId)return;
  const n=Math.max(0,Math.min(current.days,Math.round((e.clientX-current.rect.left)/current.rect.width*current.days)));
  const date=iso(current.today+n*dayMs);
  if(current.lastDate===date)return;
  current.lastDate=date;
  edit(current.row,date);setDragPreview({id:current.row.id,date});
 }
 function cancelDrag(e:PointerEvent){
  const current=drag.current;
  if(!current||current.pointer!==e.pointerId)return;
  const next={...draftRef.current},id=current.row.id;
  if(current.before)next[id]=current.before;else delete next[id];
  update(next);
  drag.current=null;setDragPreview(null);
 }
 function endDrag(e:PointerEvent){if(drag.current?.pointer!==e.pointerId)return;drag.current=null;setDragPreview(null);}
 function dismiss(){if(!lock.current&&(!Object.keys(draftRef.current).length||window.confirm('放弃尚未应用的 DDL 调整？')))close();}
 const missingDates=data?.rows.some(row=>!row.manual&&!row.recommended_date);
 const eventOffset=data?.event_date?daysBetween(data.today,data.event_date):null;
 const startLabel=eventOffset===null?'':eventOffset<0?`已开始 ${-eventOffset} 天`:eventOffset===0?'今天开始':`第 ${eventOffset+1} 天开始`;

 return <Overlay title="管理 DDL" close={dismiss} wide className="event-deadline-dialog">
  <div className="deadline-toolbar">
   <div><p>{data?.event_name||'活动'}</p><div className="deadline-legend"><span><i className="deadline-legend-dot old"/>原 DDL</span><span><i className="deadline-legend-dot new"/>新 DDL</span></div></div>
   <div className="deadline-recommend">
    <label htmlFor="deadline-redundancy">冗余度</label>
    <div className="deadline-slider"><span>最提前</span><input id="deadline-redundancy" aria-label="DDL 冗余度" type="range" min="0" max="100" value={redundancy} disabled={busy} onChange={e=>setRedundancy(Number(e.target.value))}/><span>最滞后</span></div>
    <button type="button" className="btn btn-secondary" disabled={!data||busy} onClick={e=>void recommend(e.detail>0)}><Lightbulb size={14}/>推荐 DDL</button>
   </div>
  </div>
  {error&&<p className="error-box" role="alert">{error}{!data&&<button type="button" className="btn btn-quiet" onClick={()=>setReload(n=>n+1)}>重试</button>}</p>}
  {!data&&!error&&<p className="muted">正在加载…</p>}
  {missingDates&&<p className="deadline-hint">部分任务尚缺活动日期，可先手动安排。</p>}
  {data&&<>
   {!data.rows.length?<p className="deadline-empty">暂无需要安排 DDL 的任务。</p>:<div className="deadline-scroll"><div className="deadline-chart" ref={markers.ref}>
    <div className="deadline-axis"><span className="deadline-name">任务</span><div className="deadline-scale" ref={scaleRef}><span className="deadline-today-label">今天</span>{ticks.map((n,i)=>{const date=iso(parse(data.today)+n*dayMs);return i%labelStride===0?<span className="deadline-week-label" key={n} title={`${date} 周一`} style={{left:`${n/days*100}%`,transform:n===0?'none':undefined}}>{dayLabel(date)}</span>:null;})}{data.event_date&&<span className={`deadline-event-label ${pos(data.event_date)<12?'is-start':pos(data.event_date)>88?'is-end':''}`} title="以今天为第 1 天" style={{left:`${pos(data.event_date)}%`}}><strong>活动{startLabel}</strong><small>{fullDayLabel(data.event_date)}</small></span>}</div><span>新 DDL</span></div>
    {data.rows.map(row=>{
     const value=draft[row.id]?.date??row.date,manual=row.manual||draft[row.id]?.source==='manual';
     const meta=value&&data.event_date?relativeDeadline(value,data.today,data.event_date):null;
     const preview=dragPreview?.id===row.id?dragPreview.date:null;
     return <div className="deadline-row" key={row.id}>
      <div className="deadline-name"><strong title={row.reason}>{row.title}</strong>{manual&&<LockKeyhole size={12} aria-label="已手动设置，不参与推荐"/>}</div>
      <div className="deadline-track" onPointerMove={movePointer} onPointerUp={endDrag} onPointerCancel={cancelDrag}>
       {ticks.map(n=><i className="deadline-gridline" key={n} style={{left:`${n/days*100}%`}}/>)}
       {data.event_date&&<i className="deadline-event-line" style={{left:`${pos(data.event_date)}%`}}/>}
       {preview&&<span role="tooltip" className={`deadline-drag-tooltip ${pos(preview)>80?'near-end':''}`} style={{left:`${pos(preview)}%`}}>{fullDayLabel(preview)}</span>}
       <i className="deadline-dot old" style={{left:`${pos(row.date)}%`}} title={`原 DDL：${row.date||'未定'}`}/>
       <button type="button" className="deadline-dot new" style={{left:`${pos(value)}%`}} disabled={busy} onPointerDown={e=>startDrag(e,row)} onLostPointerCapture={endDrag} role="slider" aria-label={`${row.title}新DDL`} aria-valuemin={0} aria-valuemax={days} aria-valuenow={Math.round(pos(value)*days/100)} aria-valuetext={value?fullDayLabel(value):'未定'} title={`原：${row.date||'未定'} → 新：${value||'未定'} · 拖动调整`} onKeyDown={e=>{
        if(!['ArrowLeft','ArrowRight'].includes(e.key))return;
        e.preventDefault();const step=e.shiftKey?7:1;
        const n=Math.max(0,Math.min(days,Math.round(pos(value)*days/100)+(e.key==='ArrowLeft'?-step:step)));
        edit(row,iso(parse(data.today)+n*dayMs));
       }}/>
      </div>
      <div className="deadline-date-cell"><label className="deadline-date-picker"><span>{value?fullDayLabel(value):'未定'}</span><input type="date" className="deadline-date-input" aria-label={`${row.title}截止日期`} value={value||''} disabled={busy} onClick={e=>{try{e.currentTarget.showPicker?.();}catch{}}} onChange={e=>e.target.value&&edit(row,e.target.value)}/></label>{meta&&<small>{meta.event} · {meta.today}</small>}</div>
     </div>;
    })}
   </div></div>}
   <footer className="deadline-footer"><span>拖动蓝点调整；<LockKeyhole size={12}/> 手动设置会保留</span><div>
    <button type="button" className="btn btn-quiet" disabled={busy||!Object.keys(draft).length} onClick={()=>update({})}><RotateCcw size={14}/>撤销调整</button>
    <button type="button" className="btn btn-primary" disabled={busy||!Object.keys(draft).length} onClick={()=>void save()}>{busy?'处理中…':'应用调整'}</button>
   </div></footer>
  </>}
 </Overlay>;
}
