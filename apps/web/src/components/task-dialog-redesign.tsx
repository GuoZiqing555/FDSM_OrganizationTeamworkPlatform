'use client';
import {browserId} from '@/lib/browser-id';

import * as React from 'react';
import {LinkedTextarea,LinkifiedText} from './linkified-text';
import {useFeatures} from '@/lib/features';
import {useRetainedSurface} from '@/lib/motion';
import {EventLocationField,locationSpec} from './event-location-field';
import {TaskDeadline} from './task-deadline';
import {Region} from './region';
import {activityType, canRemoveComponent, isVenueTask, assembleTaskComponents, componentLabels} from '@/lib/task-assembly';
import {TaskReview} from './task-review';
import {TaskCardReminder,TaskMessageBoard} from './task-card-activity';
import {TaskDocuments} from './task-documents';
import {ParseDocumentButton} from './parse-document-button';
import Link from '@/lib/tenant-navigation';
import { Copy, ImageMinus, RotateCcw, Plus, X } from 'lucide-react';
import { api, patch, post, remove } from '@/lib/api';
import { taskStates, taskState } from '@/lib/workspace';
import { createSerialAutosave } from '@/lib/serial-autosave';
import { FilePicker, downloadFile } from './selection';
import { Overlay } from './workspace-ui';
import {AssigneeControl} from './assignee-control';
import {useUploadQueue} from './upload-queue';
import {useSharedWorkspace} from '@/lib/shared-workspace';

type StateKey = 'todo' | 'in_progress' | 'done' | 'not_needed';
const downloadItems=(item:any)=>item.items??[];
const timestamp=(value:string)=>new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(value));

function TimeEditor({value,onChange,disabled,kind='datetime'}:{value:any;onChange:(value:any)=>void;disabled:boolean;kind?:string}){
  const change=(key:string,part:any)=>onChange({...value,[key]:{...value[key],...part},timezone:'Asia/Shanghai'});
  return <div className="task-time-fields">{kind!=='time'&&<><label>日期<input type="date" disabled={disabled} value={value.date?.value||''} onChange={e=>change('date',{value:e.target.value||null,certainty:e.target.value?(value.date?.certainty==='tentative'?'tentative':'confirmed'):'unknown'})}/></label><label>日期状态<select disabled={disabled} value={value.date?.certainty||'unknown'} onChange={e=>change('date',{certainty:e.target.value,...(e.target.value==='unknown'?{value:null}:{})})}><option value="unknown">待定</option><option value="tentative" disabled={!value.date?.value}>暂定</option><option value="confirmed" disabled={!value.date?.value}>确定</option></select></label></>}{kind!=='date'&&<><label>开始时间<input type="time" disabled={disabled} value={value.time_of_day?.start||''} onChange={e=>change('time_of_day',{start:e.target.value||null,certainty:e.target.value?(value.time_of_day?.certainty==='tentative'?'tentative':'confirmed'):'unknown'})}/></label><label>结束时间<input type="time" disabled={disabled} value={value.time_of_day?.end||''} onChange={e=>change('time_of_day',{end:e.target.value||null})}/></label><label>时间状态<select disabled={disabled} value={value.time_of_day?.certainty||'unknown'} onChange={e=>change('time_of_day',{certainty:e.target.value,...(e.target.value==='unknown'?{start:null,end:null}:{})})}><option value="unknown">待定</option><option value="tentative" disabled={!value.time_of_day?.start}>暂定</option><option value="confirmed" disabled={!value.time_of_day?.start}>确定</option></select></label></>}</div>;
}

function StatusDots({ value, onChange, disabled = false, small = false, includeDeferred = true }: { value: string; onChange: (value: string) => void; disabled?: boolean; small?: boolean; includeDeferred?: boolean }) {
  const states = includeDeferred ? taskStates : taskStates.filter(item => item.key !== 'not_needed');
  return <div className={`task-status-dots ${small ? 'small' : ''}`} role="group" aria-label="任务状态">
    {states.map(item => <button type="button" key={item.key} aria-label={item.label} title={item.label} aria-pressed={value === item.key} disabled={disabled} data-task-state={item.key} className={`task-status-dot ${value === item.key ? 'is-filled' : ''}`} onClick={() => onChange(item.key)} />)}
  </div>;
}

function UploadButton({disabled,onChange}:{disabled:boolean;onChange:(event:React.ChangeEvent<HTMLInputElement>)=>void}){
  const input=React.useRef<HTMLInputElement>(null);
  return <><button type="button" className="task-upload-button" disabled={disabled} onClick={()=>input.current?.click()}>+上传</button><input ref={input} className="task-file-input" type="file" multiple hidden disabled={disabled} onChange={onChange}/></>;
}

function InlineTitle({ value, editable, onChange }: { value: string; editable: boolean; onChange: (value: string) => void }) {
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState(value);
  React.useEffect(() => setDraft(value), [value]);
  if (!editing || !editable) return <button type="button" className="task-title" onClick={() => editable && setEditing(true)}>{value || '未命名任务'}</button>;
  return <input autoFocus className="task-title-input" value={draft} onChange={event => setDraft(event.target.value)} onBlur={() => { setEditing(false); if (draft.trim()) onChange(draft.trim()); }} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); if (event.key === 'Escape') { setDraft(value); setEditing(false); } }} />;
}

function UploadHistory({ rows, onDownload,taskId,canEdit,flush,canManageGallery,onRemoved }: { rows: any[]; onDownload: (row: any) => void;taskId:string;canEdit:boolean;flush:()=>Promise<boolean>;canManageGallery?:boolean;onRemoved?:()=>void }) {
  const [busy,setBusy]=React.useState<string|null>(null);
  const [galleryError,setGalleryError]=React.useState('');
  const shared=useSharedWorkspace();
  const removeGallery=async(row:any)=>{if(!row.gallery_excluded&&!confirm(`将“${row.title}”移出照片库？可以在这里恢复，上传历史仍会保留。`))return;setBusy(row.version_id);setGalleryError('');try{if(!await flush())return;if(shared?.full)await shared.operation({kind:row.gallery_excluded?'media_restore':'media_remove',id:row.media_id});else if(row.gallery_excluded)await post(`media/${row.media_id}/restore`,{});else await remove(`media/${row.media_id}`);await onRemoved?.();}catch(e:any){setGalleryError(e.message||'操作失败，请重试');}finally{setBusy(null);}};
  return <div className="task-upload-history">{galleryError&&<p className="error-text">{galleryError}</p>}{rows.map(row => <div className="task-upload-record" key={row.version_id || `${row.asset_id}-${row.created_at}`}><i className="task-timeline-dot" /><button type="button" className="task-file-link" onClick={() => onDownload(row)}>{row.title}</button><span className="task-upload-meta">{row.uploaded_by_person_id ? <Link href={`/people/${row.uploaded_by_person_id}`}>{row.uploaded_by_name || '上传者'}</Link> : row.uploaded_by_name || '上传者'} · {timestamp(row.created_at)}</span>
  <Region name="task.history.actions" items={{
  gallery:(row.can_manage_gallery??canManageGallery)&&row.media_id&&<button type="button" className="task-gallery-action" disabled={busy!==null} onClick={()=>void removeGallery(row)}>
    {row.gallery_excluded?<RotateCcw size={13} aria-hidden="true"/>:<ImageMinus size={13} aria-hidden="true"/>}
    {busy===row.version_id?'处理中…':row.gallery_excluded?'恢复收录':'移出图片库'}
  </button>,
  parse:<ParseDocumentButton assetId={row.asset_id} versionId={row.version_id} name={row.title} taskId={taskId} canEdit={canEdit} flush={flush}/>,
  }}/></div>)}</div>;
}

type TaskDialogProps={
  id?:string|null;close:()=>void;changed?:()=>Promise<void>;onNavigate?:(href:string)=>void;
  templateScope?:{projectId:string;eventId:string};
};

export function TaskDialog({id,...props}:TaskDialogProps){
 const {flags,ready}=useFeatures();
 const visible=useRetainedSurface(id??null,ready&&flags.animations,'--motion-dialog-exit');
 return visible?<TaskDialogContent key={visible} {...props} id={visible} open={!!id}/>:null;
}

function TaskDialogContent({id,open,close,changed,onNavigate,templateScope}:TaskDialogProps&{id:string;open:boolean}){
  const shared=useSharedWorkspace();
  const structural=Boolean(templateScope);

  const templatePath=templateScope?`admin/templates/${templateScope.projectId}`:null;
  const taskPath=templateScope?`${templatePath}/events/${templateScope.eventId}/tasks/${id}`:`tasks/${id}`;
  const {enqueue}=useUploadQueue();
  const [task, setTask] = React.useState<any>(null);
  const [draft, renderDraft] = React.useState<any>(null);
  const draftRef=React.useRef<any>(null);
  const taskRef=React.useRef<any>(null);
  const setDraft=(value:any)=>{const next=typeof value==='function'?value(draftRef.current):value;draftRef.current=next;renderDraft(next);};
  const [copyStatus,setCopyStatus]=React.useState('');
  const [people, setPeople] = React.useState<any[]>([]);
  const [files, setFiles] = React.useState<any[]>([]);
  const [editing, setEditing] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const [downloadFor, setDownloadFor] = React.useState<string | null>(null);
  const [downloadNote, setDownloadNote] = React.useState('');
  const [downloadAssets, setDownloadAssets] = React.useState<string[]>([]);
  const [adding, setAdding] = React.useState(false);
  const saver=React.useRef<ReturnType<typeof createSerialAutosave<any>>|null>(null);
  const composing=React.useRef(false);
  const savedDraft=React.useRef('');
  const autosaveTimer=React.useRef<ReturnType<typeof setTimeout>|null>(null);
  const mounted=React.useRef(false),loadSequence=React.useRef(0);
  React.useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;loadSequence.current++;};},[]);

  const load = React.useCallback((discardDraft=false) => {
    if(!mounted.current)return Promise.resolve();
    const sequence=++loadSequence.current;
    const directory=structural?[]:shared?shared.full?shared.people():[]:api<any[]>('directory').catch(()=>[]);
    const files=structural?[]:shared?shared.full?shared.operation<any[]>({kind:'files'}):[]:api<any[]>('file-picker').catch(()=>[]);
    return Promise.all([shared?shared.task(id):api<any>(taskPath),directory,files]).then(([value, personOptions, fileOptions]) => {
      if(!mounted.current||sequence!==loadSequence.current)return;
      if(!discardDraft&&draftRef.current&&JSON.stringify(draftRef.current)!==savedDraft.current){
        // Background uploads must not replace text being typed. Keep the base
        // version too, so a subsequent save detects the conflict rather than
        // overwriting the server state with an old workspace snapshot.
        setTask((current:any)=>current?{...current,uploads:value.uploads,references:value.references}:current);
        setPeople(personOptions);setFiles(fileOptions);return;
      }
      taskRef.current=value;setTask(value); setPeople(personOptions); setFiles(fileOptions);
      const nextDraft={ title: value.title, notes: value.notes || '', deadline_spec: value.deadline_spec || { mode: 'event' }, workspace: { ...value.workspace, components: value.workspace?.components || [] }, event_time_spec: value.event?.time_spec || {} };
      savedDraft.current=JSON.stringify(nextDraft);
      setDraft(nextDraft);
    }).catch(error => {if(mounted.current&&sequence===loadSequence.current)setError(error.message || '任务加载失败');});
  }, [taskPath,structural,shared,id]);
  React.useEffect(() => { void load(); }, [load]);

  const state = draft ? taskState(draft) as StateKey : 'todo';
  const canEdit = Boolean(task?.can_edit) && !busy;
  const {flags:localFlags,ready,error:featureError,refresh:refreshFeatures} = useFeatures();
  const flags={...localFlags,...shared?.display};
  const labels=componentLabels;
  const components = () => draft?.workspace?.components || [];
  const venue=isVenueTask(draft);
  const {simple,componentAvailable,canRestoreType,canAddType,sharesParentState,renderer}=assembleTaskComponents({
    flags,ready,venue,structural:!!structural,components:components(),
  });
  const componentState=(item:any)=>!flags.component_status||sharesParentState(item.type)?state:item.state||'todo';
  if(!saver.current)saver.current=createSerialAutosave({
    read:()=>draftRef.current,
    dirty:()=>JSON.stringify(draftRef.current)!==savedDraft.current,
    valid:current=>!!current.title.trim()&&!current.workspace.components.some((c:any)=>!c.label.trim()),
    persist:async current=>{
      const base=taskRef.current,snapshot=JSON.stringify(current);
      const payload:any={title:current.title,notes:current.notes,deadline_spec:current.deadline_spec,workspace:current.workspace,expected_version:base.version};
      if(current.locationEdit&&base.event){
        payload.event_location_spec=locationSpec(current.locationEdit.value,current.locationEdit.tentative);
        payload.event_expected_version=base.event.version;
      }
      if(current.responsibilitiesEdited)payload.assignee_account_id=null;
      if(base.event&&JSON.stringify(current.event_time_spec)!==JSON.stringify(base.event.time_spec||{})){payload.event_time_spec=current.event_time_spec;payload.event_expected_version=base.event.version;}
      if(templatePath)await patch(templatePath,{
        ...payload,action:'update_task',event_id:templateScope!.eventId,task_id:id,
      });
      else if(shared)await shared.saveTask(base,payload);
      else await patch(taskPath,payload);
      const fresh=await (shared?shared.task(id):api<any>(taskPath));
      taskRef.current=fresh;setTask(fresh);savedDraft.current=snapshot;
      if(JSON.stringify(draftRef.current)===snapshot){
        const next={title:fresh.title,notes:fresh.notes||'',deadline_spec:fresh.deadline_spec,workspace:fresh.workspace,event_time_spec:fresh.event?.time_spec||{}};
        savedDraft.current=JSON.stringify(next);setDraft(next);
      }
    }
  });
  const update = async (body: any = {}) => {
    if(!taskRef.current?.can_edit)return false;
    if(Object.keys(body).length)setDraft((current:any)=>({...current,...body}));
    if(autosaveTimer.current)clearTimeout(autosaveTimer.current);
    try{const ok=await saver.current!();if(!ok)return false;setError('');if(changed)await changed();return true;}
    catch(err:any){setError(err.message||'自动保存失败，请重试');return false;}
  };
  React.useEffect(()=>{
    if(!task||!draft||!canEdit||composing.current)return;
    const snapshot=JSON.stringify(draft);
    if(snapshot===savedDraft.current)return;
    if(autosaveTimer.current)clearTimeout(autosaveTimer.current);
    autosaveTimer.current=setTimeout(()=>{void update();},420);
    return()=>{if(autosaveTimer.current)clearTimeout(autosaveTimer.current);};
  },[draft,canEdit]);
  const updateWorkspace = (workspace: any) => { setDraft((current: any) => ({ ...current, workspace: { ...current.workspace, ...workspace } })); };
  const component = (componentId: string, value: any) => updateWorkspace({ components: components().map((item: any) => item.id === componentId ? { ...item, ...value } : item) });
  const openFile=(row:any)=>{
    const path='assets/'+row.asset_id+(row.version_id?'/versions/'+row.version_id:'')+'/download';
    void (shared?.full?shared.downloadAsset(row.asset_id,row.version_id,row.title):downloadFile(path,row.title)).catch(err=>setError(err.message));
  };
  const upload = async (event: React.ChangeEvent<HTMLInputElement>, componentId: string) => {
    const selected = [...(event.target.files || [])]; event.target.value = '';
    if(!selected.length||!await update())return;
    for (const file of selected) {
      if (!file.size||file.size > 2 * 1024 * 1024 * 1024) { setError('请选择非空且不超过 2GB 的文件'); continue; }
      enqueue({file,endpoint:`tasks/${id}/assets`,fields:{component_id:componentId},transport:shared?.full?(progress,signal)=>shared.uploadFile(id,componentId,file,progress,signal):undefined,onDone:async()=>{await load();if(changed)await changed();}});
    }
  };
  const localReference = async (event: React.ChangeEvent<HTMLInputElement>) => { const selected=[...(event.target.files||[])];event.target.value='';setBusy(true);try{for(const file of selected){if(file.size>2*1024*1024*1024)throw Error('单个文件不能超过 2GB');const form=new FormData();form.append('file',file);const created=shared?.full&&downloadFor?await shared.uploadFile(id,downloadFor,file):await post<any>('assets/upload',form);setDownloadAssets(value=>[...value,created.asset_id]);setFiles(value=>[...value,{id:created.asset_id,title:file.name}]);}}catch(err:any){setError(err.message||'文件上传失败');}finally{setBusy(false);}};
  const addComponent = (type:string,text='') => {
    if(!canEdit||!labels[type]||!canAddType(type))return;
    const item={id:browserId(),type,label:labels[type],state:'todo',text,assignee_ids:[],asset_ids:[],...(type==='download'?{items:[]}:{}),...(type==='datetime'?{time_spec:{}}:{})};
    setDraft((current:any)=>({...current,workspace:{...current.workspace,components:[...current.workspace.components,item]}}));setAdding(false);
  };
  const removable=(item:any)=>canRemoveComponent(draft.workspace.template_key,item,components());
  const removeComponent=(item:any)=>{if(!canEdit||!removable(item))return;setDraft((current:any)=>({...current,workspace:{...current.workspace,components:current.workspace.components.filter((c:any)=>c.id!==item.id),removed_components:[...(current.workspace.removed_components||[]).filter((c:any)=>c.id!==item.id),{...item,removed_at:new Date().toISOString()}]}}));if(downloadFor===item.id)setDownloadFor(null);};
  const removeControl=(item:any)=>editing&&removable(item)&&<button type="button" className="task-remove-component" disabled={!canEdit} aria-label={`删除子任务：${item.label}`} title={`删除${item.label}`} onClick={()=>removeComponent(item)}><X size={17}/></button>;
  const save = async (event: React.FormEvent) => { event.preventDefault(); await update(); };
  const removeTask=async()=>{
    if(!confirm(structural?'确认从模板移除这个任务？':'确认移除这个任务？管理员可以从回收站恢复。'))return;
    try{
      if(templatePath){
        if(!await update())return;
        await patch(templatePath,{action:'remove_task',task_id:id,event_id:templateScope!.eventId,expected_version:taskRef.current.version});
      }else if(shared?.full)await shared.remove('task',id);else await remove(`task/${id}`);
      if(changed)await changed();
      close();
    }catch(err:any){setError(err.message||'删除失败');}
  };
  const closePending=React.useRef(false),isOpen=React.useRef(open);
  React.useLayoutEffect(()=>{isOpen.current=open;return()=>{isOpen.current=false;};},[open]);
  const requestClose=async(afterClose=close)=>{
    if(busy||closePending.current)return;
    closePending.current=true;
    try{
      if(taskRef.current?.can_edit&&!await update())return;
      if(isOpen.current)afterClose();
    }finally{closePending.current=false;}
  };

  const header = !task ? <h2>任务</h2> : <div className="task-dialog-header" data-task-state={state}><div className="task-header-main"><InlineTitle value={draft?.title||task.title} editable={canEdit} onChange={value => { setDraft((current: any) => ({ ...current, title: value })); void update({ title: value }); }} />{!structural&&<StatusDots value={state} disabled={!canEdit} onChange={value => void update({ workspace: { ...draft.workspace, state: value } })} />}</div>{!structural&&(!shared||shared.full)&&<AssigneeControl defaultDepartments={task.assignee_departments} people={people} value={[...new Set<string>([...(draft?.responsibilitiesEdited?[]:[task.assignee_account_id].filter(Boolean)),...(draft?.workspace?.assignee_ids||[])])]} onChange={value => void update({ workspace: { ...draft.workspace, assignee_ids: value },responsibilitiesEdited:true })} disabled={!canEdit} />}</div>;
  const backupDraft=()=>{const url=URL.createObjectURL(new Blob([JSON.stringify(draftRef.current,null,2)],{type:'application/json;charset=utf-8'}));const link=document.createElement('a');link.href=url;link.download='任务草稿.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
  if (!task || !draft || !ready) return <Overlay title="任务" open={open} close={()=>void requestClose()} wide className="task-dialog" header={header}>
    {!ready&&featureError?<><p role="alert">无法读取组织的任务卡片设置</p><button type="button" onClick={()=>void refreshFeatures()}>重新加载</button></>:
      error?<><p role="alert">{error}</p><button type="button" onClick={()=>void load()}>重新加载</button></>:
      <div className="task-loading" role="status">正在加载任务…<i/><i/><i/></div>}
  </Overlay>;
  const venueLocation=draft.locationEdit??{value:task.event?.location_spec?.value||'',tentative:task.event?.location_spec?.certainty==='tentative'};
  const board=!venue&&components().find((item:any)=>item.type==='message_board');
  const reminder=!venue&&components().find((item:any)=>item.type==='personal_reminder');
  const componentTitle=(item:any,label:string)=><input
    className="task-subtask-title-input" style={{width:`${Math.max(4,Array.from(label).length)}em`}}
    aria-label={label||componentLabels[item.type]||'子任务标题'} value={label} disabled={!canEdit||!!shared&&!shared.native}
    onChange={event=>component(item.id,{label:event.target.value})}/>;
  const subtaskHeading=(item:any,label=item.label??componentLabels[item.type]??'子任务')=>{
    const sharedState=sharesParentState(item.type);
    return <div className="task-subtask-head">
      {componentTitle(item,label)}
      {!structural&&<Region name="task.component.actions" items={{
        upload:item.type==='upload'&&<UploadButton disabled={!canEdit} onChange={event=>void upload(event,item.id)}/>,
        addReference:item.type==='download'&&canEdit&&<button type="button" className="task-new-download" onClick={()=>{setDownloadFor(downloadFor===item.id?null:item.id);}}>+ 新建</button>,
        status:!sharedState&&flags.component_status&&<StatusDots value={item.state||'todo'} small disabled={!canEdit||!!shared&&!shared.native} onChange={value=>void update({workspace:{...draft.workspace,components:components().map((entry:any)=>entry.id===item.id?{...entry,state:value}:entry)}})}/>,
        assignees:!sharedState&&flags.component_assignees&&(!shared||shared.full)&&<AssigneeControl defaultDepartments={task.assignee_departments} people={people} value={item.assignee_ids||[]} onChange={value=>component(item.id,{assignee_ids:value})} disabled={!canEdit}/>,
      }}/>}{removeControl(item)}
    </div>;
  };
  const bodyRenderers:Record<string,(item:any)=>React.ReactNode>={
    upload:item=><UploadHistory rows={(task.uploads || []).filter((row: any) => row.component_id === item.id || (!row.component_id && item.id===components().find((c:any)=>c.type==='upload')?.id))} onDownload={row=>openFile(row)} taskId={id} canEdit={canEdit} flush={()=>update()} canManageGallery={task.can_manage_gallery} onRemoved={()=>void load()} />,
    text:item=><div className="task-inline-text"><LinkedTextarea rows={3} value={item.text || ''} placeholder="点击输入文字记录" disabled={!canEdit} onChange={event => component(item.id, { text: event.target.value })} /><p className="task-text-author">{item.last_editor_name && <><span>{people.find(p=>p.id===item.last_editor_id)?.person_id?<Link href={`/people/${people.find(p=>p.id===item.last_editor_id).person_id}`}>{item.last_editor_name}</Link>:item.last_editor_name}</span></>}</p></div>,
    document:item=><TaskDocuments taskId={id} componentId={item.id} canEdit={canEdit} flush={()=>update()} />,
    check:item=><LinkedTextarea className="task-inline-text" rows={2} value={item.text || ''} placeholder="点击输入待办说明" disabled={!canEdit} onChange={event => component(item.id, { text: event.target.value })} />,
    time:item=><TimeEditor kind={item.type} disabled={!canEdit} value={item.type==='datetime'||!task.event?item.time_spec||{}:draft.event_time_spec} onChange={value=>item.type==='datetime'||!task.event?component(item.id,{time_spec:value}):setDraft((current:any)=>({...current,event_time_spec:value}))}/>,
    download:item=><><div className="task-download-items">{downloadItems(item).map((entry: any) => <div className="task-download-item" key={entry.id}><i className="task-timeline-dot" /><input className="task-download-note" aria-label="资料说明" disabled={!canEdit} value={entry.note||''} placeholder="点击填写说明" onChange={e=>component(item.id,{items:downloadItems(item).map((row:any)=>row.id===entry.id?{...row,note:e.target.value}:row)})}/>{(entry.asset_ids || []).map((assetId: string) => <button type="button" className="task-file-link" disabled={!files.some(f=>f.id===assetId)} key={assetId} onClick={() => { const file = files.find(value => value.id === assetId); if(file)openFile({asset_id:file.id,title:file.title,mime:file.mime}); }}>{files.find(value => value.id === assetId)?.title || '文件不可访问'}</button>)}</div>)}</div>{downloadFor === item.id && <div className="task-download-editor"><input placeholder="说明" value={downloadNote} onChange={event => setDownloadNote(event.target.value)} /><FilePicker value={downloadAssets} onChange={setDownloadAssets} /><label className="task-local-file">从本地上传到文件库<input type="file" multiple hidden disabled={!canEdit} onChange={event => void localReference(event)} /></label><button type="button" className="btn btn-primary btn-small" disabled={!canEdit||!downloadAssets.length} onClick={() => { component(item.id, { items: [...downloadItems(item), { id: browserId(), note: downloadNote, asset_ids: downloadAssets }] }); setDownloadFor(null); setDownloadNote(''); setDownloadAssets([]); }}>添加资料</button></div>}</>,
  };
  const renderBody=(item:any)=>{
    const type=renderer(item.type);
    return type&&Object.hasOwn(bodyRenderers,type)?bodyRenderers[type](item):null;
  };
  const locationLink=(href:string,label:string)=><Link href={href} onClick={event=>{
    if(event.button||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
    event.preventDefault();void requestClose(()=>onNavigate?.(href));
  }}>{label}</Link>;
  const location=onNavigate&&<nav className="task-location" aria-label="任务所属位置">
    {locationLink('/projects/'+task.project_id,task.project_name||'所属项目')}
    {task.event&&<><span aria-hidden="true">›</span>{locationLink('/events/'+task.event.id,task.event.canonical_name||'未命名活动')}</>}
  </nav>;
  return <Overlay title={task.title} open={open} close={()=>void requestClose()} wide className="task-dialog" header={location?<div className="task-located-header">{location}{header}</div>:header}>
    {error && <div className="error-box" role="alert"><p>{error}；当前草稿仍保留在本窗口。</p><button type="button" className="btn btn-small btn-quiet" onClick={()=>void update()}>重试</button><button type="button" className="btn btn-small btn-quiet" onClick={backupDraft}>下载草稿</button><button type="button" className="btn btn-small btn-quiet" onClick={()=>{if(confirm('重新加载会放弃本窗口尚未保存的修改。可以先下载草稿。')){if(autosaveTimer.current)clearTimeout(autosaveTimer.current);void load(true).then(()=>setError(''));}}}>放弃草稿并重新加载</button></div>}
    {task.workspace?.warning&&<p className="task-warning">{task.workspace.warning}</p>}
    {task.namecard_hint&&<section className="task-namecard-hint">
      <div className="task-namecard-heading"><strong>同活动人员名单</strong><button type="button" className="task-copy-names" onClick={async()=>{try{await navigator.clipboard.writeText(task.namecard_hint);setCopyStatus('已复制');}catch{setCopyStatus('复制失败，请手动选择文字复制');}}}><Copy size={14}/>复制名单</button></div>
      <p className="task-namecard-names"><LinkifiedText text={task.namecard_hint}/></p>{copyStatus&&<small role="status">{copyStatus}</small>}
    </section>}
    <TaskDeadline value={draft.deadline_spec} onChange={value => setDraft((current: any) => ({ ...current, deadline_spec: {...value,manual:true,source:'manual'} }))} editable={canEdit} structureOnly={structural}/>
    <form data-motion-entry="loaded" onSubmit={save} className={`task-form ${editing?'is-editing':''}`} onCompositionStart={()=>{composing.current=true;if(autosaveTimer.current)clearTimeout(autosaveTimer.current);}} onCompositionEnd={()=>{composing.current=false;setDraft((current:any)=>({...current}));}}><div className="task-subtask-list">
     {venue&&<Region name="task.venue" items={{location:structural?<p>使用所属活动的地点</p>:task.event?
      <EventLocationField label="活动地点" value={venueLocation.value} tentative={venueLocation.tentative}
       disabled={!canEdit||!!shared&&!shared.native} change={(value,tentative)=>setDraft((current:any)=>({...current,locationEdit:{value,tentative}}))}/>:
      <p className="muted">此任务尚未关联活动</p>}}/>}
     {!venue&&components().filter((item:any)=>
      structural||(!activityType(item.type)&&componentAvailable(item.type))).map((item: any) => {
      if(!structural&&item.type==='review')return <TaskReview setTaskBusy={setBusy} key={item.id} taskId={id} version={task.version} item={item} state={state} canEdit={canEdit} people={people} removeControl={<>{removeControl(item)}</>} onChange={value=>component(item.id,value)} flush={()=>update()} refresh={async()=>{await load();if(changed)await changed();}}/>;
      if(!structural&&simple&&item.type==='text'){
        const originalLabel=item.label??componentLabels.text;
        const label=flags.workspace_mode!=='two_level'&&originalLabel===componentLabels.text?'留言板':originalLabel;
        const componentText=item.text?.trim()?[{id:'text-'+item.id,body:item.text,sender_name:item.last_editor_name||'任务正文',created_at:item.last_edited_at}]:[];
        return <TaskMessageBoard key={item.id} taskId={id} componentId={item.id} state={componentState(item)} label={label} componentText={componentText} heading={subtaskHeading(item,label)}
          readOnly={!!shared&&!shared.full} sharedText={shared&&!shared.full&&canEdit?{value:item.text||'',change:value=>component(item.id,{text:value})}:undefined} flush={task.can_edit?()=>update():undefined}/>;
      }
      return <section className={`task-subtask task-subtask-${item.type}`} data-task-state={componentState(item)} key={item.id}>
      {subtaskHeading(item)}
      {!structural&&renderBody(item)}
    </section>;})}
    {!structural&&(!shared||shared.full)&&board&&<TaskMessageBoard key={board.id} taskId={id} componentId={board.id} state={state} label={board.label??'留言板'} title={componentTitle(board,board.label??'留言板')} control={<>{removeControl(board)}</>} flush={task.can_edit?()=>update():undefined} persisted={task.workspace?.components?.some((item:any)=>item.id===board.id)}/>}
    {!structural&&(!shared||shared.full)&&reminder&&<TaskCardReminder key={reminder.id} taskId={id} state={state} title={componentTitle(reminder,reminder.label??'提醒')} people={people.filter(person=>person.id!==task.viewer_id)} control={<>{removeControl(reminder)}</>} flush={task.can_edit?()=>update():undefined}/>}
    </div>
    {editing&&venue&&<Region name="task.editor.actions" items={{
     remove:<button type="button" className="btn btn-quiet danger-text" disabled={!canEdit} onClick={()=>void removeTask()}>将主任务移到回收站</button>,
    }}/>}
    {editing&&!venue&&<>
      <details className="task-edit-options" data-motion-fold><summary>{structural?'已移除子任务':'补充说明与已移除子任务'}</summary>{!structural&&<label className="task-note-field">主任务补充说明<LinkedTextarea disabled={!canEdit} rows={2} value={draft.notes||''} onChange={event=>setDraft((current:any)=>({...current,notes:event.target.value}))}/></label>}
        <Region name="task.editor.actions" items={{
         restore:(draft.workspace.removed_components||[]).filter((c:any)=>canRestoreType(c.type)&&!components().some((item:any)=>item.id===c.id)).map((c:any)=><button type="button" key={c.id} className="btn btn-quiet btn-small" disabled={!canEdit} onClick={()=>{const {removed_at,...rest}=c;setDraft((current:any)=>({...current,workspace:{...current.workspace,components:[...current.workspace.components,rest],removed_components:(current.workspace.removed_components||[]).filter((item:any)=>item.id!==c.id)}}));}}>恢复 {c.label}</button>),
         remove:<button type="button" disabled={!canEdit} className="btn btn-quiet danger-text" onClick={()=>void removeTask()}>{structural?'移除模板任务':'将主任务移到回收站'}</button>,
        }}/>
      </details>
      <div className={`task-component-add ${adding?'is-open':''}`} data-motion-detail="up"><button type="button" className="task-add-tile" disabled={!canEdit} aria-expanded={adding} aria-controls={`task-component-types-${id}`} onClick={()=>setAdding(value=>!value)}><Plus size={16}/>添加</button>
        {adding&&<div className="task-component-types" data-motion-detail="across" id={`task-component-types-${id}`} role="group" aria-label="子任务类型">{Object.entries(labels).filter(([type])=>canAddType(type)).map(([type,label])=><button type="button" key={type} disabled={!canEdit} onClick={()=>addComponent(type)}>{label}</button>)}</div>}
      </div>
    </>}
    {(!shared||shared.full)&&task.can_edit&&<footer className="task-edit-footer"><button type="button" className={`task-edit-button ${editing?'is-active':''}`} disabled={!canEdit} aria-pressed={editing} onClick={async()=>{if(editing){if(!await update())return;setAdding(false);}setEditing(value=>!value);}}>{editing?'完成编辑':'编辑'}</button></footer>}
    </form>
  </Overlay>;
}
