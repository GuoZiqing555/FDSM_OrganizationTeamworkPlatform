'use client';
import {EventLocationField,locationSpec} from './event-location-field';
import {Fragment,useEffect,useRef,useState} from 'react';
import {GripVertical,Plus} from 'lucide-react';
import {api,patch,post,remove} from '@/lib/api';
import {chronologyWarning} from '@/lib/event-timeline';
import {createSerialAutosave} from '@/lib/serial-autosave';
import {templateEventForEditor,type OrganizationTemplate} from '@/lib/organization-templates';
import {useSharedWorkspace} from '@/lib/shared-workspace';
import {Overlay,TimeFields} from './workspace-ui';

const types=[['offline_activity','线下活动'],['online_activity','线上活动'],['milestone','普通节点']];
const formBody=(name:string,tentative:boolean,kind:string,time:any,noTime:boolean,location:string,locationTentative:boolean)=>({
 canonical_name:name.trim()||null,name_tentative:tentative,event_type:kind,
 time_spec:kind==='milestone'&&noTime?{}:time,
 location_spec:kind==='offline_activity'
  ?locationSpec(location,locationTentative)
  :{certainty:'unknown'},
});
const eventBody=(event:any,template=false)=>({
 ...formBody(event?.canonical_name||'',!!event?.name_tentative,event?.event_type||'offline_activity',
  event?.time_spec||{},event?.event_type==='milestone'&&!event?.time_spec?.date?.value,event?.location_spec?.value||'',event?.location_spec?.certainty==='tentative'),
 ...(template?{agenda:event?.agenda||[]}:{}),
});
const startOf=(time:any)=>[time?.date?.value,time?.time_of_day?.start].join(' ');
export function EventEditor({event:initialEvent,projectId,events=[],close,saved,single=false,deleted,template=false,open=true}:{event?:any;projectId:string;events?:any[];close:()=>void;saved:()=>void;single?:boolean;deleted?:()=>void;template?:boolean;open?:boolean}){
 const shared=useSharedWorkspace();
 const allowCreate=!shared||shared.editProject;
 const allowReorder=!shared||shared.editProject&&shared.native;
 const [event,setEvent]=useState<any>(initialEvent||null);
 const [rows,setRows]=useState<any[]>(events),[loading,setLoading]=useState(true);
 const [name,setName]=useState(event?.canonical_name||''),[tentative,setTentative]=useState(!!event?.name_tentative);
 const [kind,setKind]=useState(event?.event_type||'offline_activity'),[time,setTime]=useState<any>(event?.time_spec||{});
 const [noTime,setNoTime]=useState(event?.event_type==='milestone'&&!event?.time_spec?.date?.value);
 const [location,setLocation]=useState(event?.location_spec?.value||''),[locationTentative,setLocationTentative]=useState(event?.location_spec?.certainty==='tentative');
 const [agenda,setAgenda]=useState<string>((event?.agenda||[]).join('\n'));
 const [preset,setPreset]=useState('none'),[beforeId,setBeforeId]=useState<string|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[dragOver,setDragOver]=useState<string|null>(null); const dragIndex=useRef<number|null>(null);
 const [saving,setSaving]=useState(false),[saveError,setSaveError]=useState('');
 const [composing,setComposing]=useState(false);
 const base=useRef<any>(initialEvent||null);
 const templateVersion=useRef(0);
 const templatePath=`admin/templates/${projectId}`;
 const body={...formBody(name,tentative,kind,time,noTime,location,locationTentative),
  ...(template?{agenda:agenda.split(/\r?\n/).map(line=>line.trim()).filter(Boolean)}:{}),
 };
 const signature=JSON.stringify(body);
 const dirty=signature!==JSON.stringify(eventBody(event,template))||(!event&&preset!=='offline');
 const draft=useRef(body);draft.current=body;
 const persist=useRef<(value:typeof body)=>Promise<void>>(async()=>{});
 const blocked=useRef('');

 const [flush]=useState(()=>createSerialAutosave({
  read:()=>draft.current,
  dirty:()=>!!base.current&&JSON.stringify(draft.current)!==JSON.stringify(eventBody(base.current,template)),
  valid:()=>true,
  persist:value=>persist.current(value),
 }));

 persist.current=async value=>{
  const current=base.current;
  const requested=JSON.stringify(value);
  setSaving(true);setSaveError('');
  try{
   if(!template&&!single&&startOf(value.time_spec)!==startOf(current.time_spec)){
    const latest=await reload();
    const proposed=latest.map(row=>row.id===current.id?{...row,...value}:row);
    const warning=chronologyWarning(proposed);
    if(warning&&!confirm(warning))throw Error('日期顺序未确认，修改尚未保存。');
   }
   let updated;
   if(template){
    const result=await patch<OrganizationTemplate>(templatePath,{...value,action:'edit_event',event_id:current.id,expected_version:current.version});
    updated=applyTemplate(result).find(row=>row.id===current.id)!;
   }else{
    const previous=eventBody(current);
    const fields=shared?.native?Object.fromEntries(Object.entries(value).filter(([key,field])=>
     JSON.stringify(field)!==JSON.stringify(previous[key as keyof typeof previous]))):value;
    const payload={...fields,expected_version:current.version};
    const result=shared?await shared.saveEvent(current.id,payload):await patch<{version:number}>(`events/${current.id}`,payload);
    const next={...current,...value,version:result.version};
    setRows(currentRows=>currentRows.map(row=>row.id===next.id?next:row));
    updated=next;
   }
   base.current=updated;
   blocked.current='';
   setEvent(updated);
   // A reload failure must not cause a second write of an already saved version.
   void Promise.resolve().then(saved).catch(()=>{});
  }catch(e:any){
   blocked.current=requested;setSaveError(e.message);throw e;
  }finally{setSaving(false);}
 };

 async function flushChanges(retry=false){
  if(composing)return false;
  if(!retry&&blocked.current===JSON.stringify(draft.current))return false;
  try{return await flush();}catch{return false;}
 }

 useEffect(()=>{
  if(!event||!dirty||busy||saving||loading||composing||blocked.current===signature)return;
  const timer=window.setTimeout(()=>void flushChanges(),550);
  return()=>window.clearTimeout(timer);
 },[event?.id,dirty,signature,busy,saving,loading,composing]);

 function applyTemplate(project:OrganizationTemplate){
  templateVersion.current=project.version;
  const events=project.events.map(row=>templateEventForEditor(row,project.version));
  setRows(events);
  return events;
 }
 async function reload(){
  if(template)return applyTemplate(await api<OrganizationTemplate>(templatePath));
  const project=await (shared?shared.project():api<any>(`projects/${projectId}`));
  setRows(project.events);
  return project.events as any[];
 }
 function select(row:any,id:string|null=null){
   base.current=row;blocked.current='';setSaveError('');
   setEvent(row);setBeforeId(id);setName(row?.canonical_name||'');setTentative(!!row?.name_tentative);
   setKind(row?.event_type||'offline_activity');setTime(row?.time_spec||{});
   setNoTime(row?.event_type==='milestone'&&!row?.time_spec?.date?.value);
   setLocation(row?.location_spec?.value||'');setLocationTentative(row?.location_spec?.certainty==='tentative');
   setAgenda((row?.agenda||[]).join('\n'));
   setPreset('none');setError('');
 }
 async function choose(row:any,id:string|null=null){
   if(busy||loading)return;
   if(row?.id===event?.id&&(row||id===beforeId))return;
   if(event&&!await flushChanges())return;
   if(!event&&dirty&&!confirm('放弃尚未添加的节点并切换吗？'))return;
   select(row?{...row,...(base.current?.id===row.id?base.current:{})}:null,id);
 }
 useEffect(()=>{void reload().then(next=>{
  const selected=next.find(row=>row.id===initialEvent?.id);
  if(single&&!selected)throw Error('活动已移入回收站，请关闭后返回工作台。');
  select(selected||next[0]||null);
 }).catch(e=>setError(e.message)).finally(()=>setLoading(false));},[projectId]);
 const confirmOrder=(next:any[])=>{const warning=template?'':chronologyWarning(next);return !warning||confirm(warning);};
 async function reorder(next:any[]){
   if(!allowReorder||busy||saving||loading)return;
   if(event&&dirty&&!await flushChanges())return;
   const ordered=next.map(row=>row.id===base.current?.id?base.current:row);
   if(!confirmOrder(ordered))return;
   setBusy(true);setError('');
   try{
    const eventIds=next.map(e=>e.id);
    let fresh;
    if(template)fresh=applyTemplate(await patch<OrganizationTemplate>(templatePath,{
     action:'reorder_events',expected_version:templateVersion.current,event_ids:eventIds,
    }));
    else{
     if(shared)await shared.reorderEvents(rows.map(e=>e.id),eventIds);
     else await patch(`projects/${projectId}/events/order`,{expected_order:rows.map(e=>e.id),event_ids:eventIds});
     fresh=await reload();
    }
    if(base.current){const updated=fresh.find(row=>row.id===base.current.id);if(updated)select(updated);}
    setError('');
    await saved();
   }
   catch(e:any){setError(e.message);await reload().catch(()=>{});}finally{setBusy(false);}
 }
 function dragStart(index:number,e:React.DragEvent){if(busy||loading){e.preventDefault();return;}dragIndex.current=index;e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',rows[index]?.id||'');}
 function dragEnd(){dragIndex.current=null;setDragOver(null);}
 function dragOverNode(e:React.DragEvent,id:string){e.preventDefault();if(dragIndex.current!==null)setDragOver(id);}
 async function dropNode(index:number){const from=dragIndex.current;dragEnd();if(from===null||from===index)return;const next=[...rows];const [item]=next.splice(from,1);next.splice(index,0,item);await reorder(next);}
 async function save(e:React.FormEvent){
   e.preventDefault();
   if(event){await flushChanges(true);return;}
   if(!allowCreate)return;
   setBusy(true);setError('');
   try{
     const latest=await reload();
     const proposed={...body,id:'new'};
     const at=beforeId===null?latest.length:latest.findIndex(e=>e.id===beforeId);
     if(at<0)throw Error('所选插入位置已被删除，请重新选择。');
     const next=[...latest.slice(0,at),proposed,...latest.slice(at)];
     if(!confirmOrder(next))return;
     const payload={...body,insert_before_event_id:beforeId,task_preset:preset};
     if(template){
      const result=await patch<OrganizationTemplate&{event_id:string}>(templatePath,{
       ...payload,action:'edit_event',expected_version:templateVersion.current,
      });
      select(applyTemplate(result).find(row=>row.id===result.event_id)||null);
     }else{
      const result=shared?await shared.addEvent(payload):await post<{id:string}>(`projects/${projectId}/events`,payload);
      const fresh=await reload();
      select(fresh.find(row=>row.id===result.id)||null);
     }
     await saved();
   }catch(e:any){setError(e.message);}finally{setBusy(false);}
 }
 async function del(){
  if(shared&&!shared.full||!event||saving)return;
  const name=event.canonical_name||'名称待定';
  if(!confirm(template?`从项目模板移除「${name}」？已创建的活动会保留。`:`将「${name}」移入回收站？管理员可以恢复。`))return;
  setBusy(true);
  try{
   if(template){
    const fresh=await patch<OrganizationTemplate>(templatePath,{action:'remove_event',event_id:event.id,expected_version:event.version});
    select(applyTemplate(fresh)[0]||null);
   }else{
    if(shared?.full)await shared.remove('event',event.id);else await remove(`event/${event.id}`);
    if(single){close();deleted?.();return;}
    select((await reload())[0]||null);
   }
   await saved();
  }catch(e:any){setError(e.message);}finally{setBusy(false);}
 }
 async function requestClose(){
  if(busy)return;
  if(event){if(await flushChanges())close();return;}
  if(!dirty||confirm('放弃尚未添加的节点并关闭吗？'))close();
 }
 const insertion=(id:string|null)=><button type="button" className={`event-insert-button ${!event&&beforeId===id?'selected':''}`} aria-pressed={!event&&beforeId===id} disabled={busy||loading} onClick={()=>choose(null,id)}><Plus size={14}/>添加</button>;
 return <Overlay title={single?'编辑活动':'编辑活动节点'} open={open} wide close={()=>void requestClose()} className={`event-builder-dialog ${single?'single-event-editor':''}`}>
   {error&&<p className="error-box" role="alert">{error}</p>}
   <div className="event-builder-layout">
    {!single&&<aside className="event-builder-timeline" aria-label="现有节点与插入位置"><h3>项目时间轴</h3>{allowReorder&&<small>按住节点拖动调整顺序，松开后自动保存</small>}
     {loading&&<p className="muted">正在加载…</p>}
     {rows.map((row,index)=><Fragment key={row.id}>{allowCreate&&(!shared||shared.native)&&insertion(row.id)}<div className={`event-builder-node ${event?.id===row.id?'selected':''} ${dragOver===row.id?'is-drag-over':''}`} draggable={allowReorder&&!busy&&!loading} aria-grabbed={dragOver===row.id} onDragStart={e=>dragStart(index,e)} onDragOver={e=>dragOverNode(e,row.id)} onDrop={()=>void dropNode(index)} onDragEnd={dragEnd}>{allowReorder&&<button type="button" className="event-node-drag-handle" aria-label="拖动节点" tabIndex={-1}><GripVertical size={15}/></button>}<button type="button" className="event-node-select" aria-pressed={event?.id===row.id} disabled={busy||loading} onClick={()=>choose(row)}><strong>{row.canonical_name||'名称待定'}</strong>{template?<small>{types.find(([type])=>type===row.event_type)?.[1]}</small>:<>{(row.time_spec?.date?.value||row.event_type!=='milestone')&&<small>{row.time_spec?.date?.value||'时间待定'}{row.time_spec?.time_of_day?.start&&` ${row.time_spec.time_of_day.start}`}</small>}{row.location_spec?.value&&row.event_type!=='online_activity'&&<small>{row.location_spec.value}</small>}</>}</button></div></Fragment>)}
     {allowCreate&&insertion(null)}
    </aside>}
    <form className="event-builder-settings form-stack" onSubmit={save}
     onCompositionStart={()=>setComposing(true)} onCompositionEnd={()=>setComposing(false)}><fieldset disabled={busy||loading}>
     {!single&&<p className="event-insertion-summary">{event?`正在编辑「${event.canonical_name||'名称待定'}」`:beforeId?`添加到「${rows.find(e=>e.id===beforeId)?.canonical_name||'名称待定'}」之前`:rows.length?'添加到最后':'添加第一个节点'}</p>}
     <div className="event-fields"><label>节点类型<select value={kind} onChange={e=>{setKind(e.target.value);}}>{types.map(([value,label])=><option value={value} key={value}>{label}</option>)}{!types.some(([value])=>value===kind)&&<option value={kind}>线下活动（原类型）</option>}</select></label>
     <div className="event-field"><div className="event-field-title"><label htmlFor="event-name">名称</label>{!template&&<label className="event-certainty"><input type="checkbox" aria-label="名称暂定" checked={tentative} onChange={e=>setTentative(e.target.checked)}/>暂定</label>}</div><input id="event-name" value={name} onChange={e=>setName(e.target.value)} placeholder={template?'活动名称':'名称待定'} required={template} maxLength={template?120:undefined}/></div></div>
     {template?<label>活动流程<textarea rows={4} value={agenda} onChange={e=>setAgenda(e.target.value)} placeholder="每行填写一个环节"/></label>:<>
     {kind==='milestone'&&<label className="check-inline"><input type="checkbox" checked={noTime} onChange={e=>setNoTime(e.target.checked)}/>不设时间（时间轴不显示日期）</label>}
     {!(kind==='milestone'&&noTime)&&<section className="event-schedule">
      <div className="event-field-title"><h3>活动时间</h3><button type="button" className="event-subtle-action" onClick={()=>setTime({})}>清空时间，保留待定</button></div>
      <TimeFields value={time} onChange={setTime} singleDate={single||shared?.singleDate}/>
     </section>}
     {kind==='offline_activity'&&<EventLocationField value={location} tentative={locationTentative} change={(value,flag)=>{setLocation(value);setLocationTentative(flag);}}/>}
     </>}
     {!event&&<label>初始任务预设<select value={preset} onChange={e=>setPreset(e.target.value)}><option value="none">不添加预设任务</option><option value="offline">线下预设：领导老师、日期、时间、地点、通知</option><option value="online">线上预设：日期、时间、通知、报名链接</option></select></label>}
     {saveError&&<div className="error-box" role="alert"><p>{saveError}</p><div className="button-group">
      <button type="button" className="btn btn-small btn-quiet" onClick={()=>void flushChanges(true)}>重试</button>
      <button type="button" className="btn btn-small btn-quiet" onClick={()=>void reload().then(fresh=>select(fresh.find(row=>row.id===event?.id)||fresh[0]||null)).catch(e=>setSaveError(e.message))}>放弃修改并重新读取</button>
     </div></div>}
     <div className="button-group event-footer">{event?<>{(!shared||shared.full)&&<button type="button" className="btn btn-quiet danger-text" disabled={saving} onClick={()=>void del()}>{template?'移除节点':'移到回收站'}</button>}<span role="status">{saveError?'尚未保存':saving||dirty?'正在自动保存…':'更改会自动保存'}</span></>:allowCreate&&<button type="submit" className="btn btn-primary">{busy?'添加中…':'添加节点'}</button>}</div>
    </fieldset></form>
   </div>
 </Overlay>;
}
