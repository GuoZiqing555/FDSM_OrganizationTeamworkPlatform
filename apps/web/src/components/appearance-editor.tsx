'use client';

import {useTabMotion} from '@/lib/motion';
import {useLayoutEffect,useMemo,useState,type CSSProperties} from 'react';
import {Check,RotateCcw,SlidersHorizontal} from 'lucide-react';
import {Shell,Empty} from '@/components/shell';
import {Region} from './region';
import {patch} from '@/lib/api';
import {useOrganizationRuntime} from '@/lib/organization-runtime';
import {appearanceSettings,appearanceUpdate,type AppearanceScope,type AppearanceSettings,type AppearanceDraft} from '@/lib/appearance-assembly';
import {taskStates} from '@/lib/workspace';
import {themeFor,useThemePreview} from '@/lib/organization-theme';
import {styles} from '../../../../packages/organization-assembly/styles.cjs';
import {groups,fields} from '../../../../packages/organization-assembly/palettes.cjs';
import {motionLevels,themeKeys,type MotionLevel,type OrganizationAppearance,type PersonalAppearance} from '../../../../packages/organization-assembly/theme.cjs';
import './appearance.css';

const tabs=['设计风格','经典配色','微调颜色'];
const palettes=groups.flatMap(([,items])=>items);
const matches=(a:Record<string,string>,b:Record<string,string>)=>themeKeys.every(key=>a[key]?.toLowerCase()===b[key]?.toLowerCase());

const paletteSamples=new Map(palettes.map(([name,colors])=>[name,themeFor({style:'classic',colors}).colors]));

function TaskSwatches({colors}:{colors:Record<string,string>}){
 return <span className="sample-tasks" aria-hidden="true" style={{background:colors.surface}}>
  {taskStates.map(({key,color})=><i key={key} style={{background:colors[color]}}/>)}
 </span>;
}

function PaletteSample({name}:{name:string}){
 const c=paletteSamples.get(name)!;
 return <span className="palette-sample" aria-hidden="true">
  {[c.sidebar,c.primary,c.accentSurface,c.text,c.background].map((background,i)=><i key={i} style={{background}}/>)}
  <TaskSwatches colors={c}/>
 </span>;
}

function Miniature({id}:{id:string}){
 const {colors:c,tokens:t}=themeFor({style:id,colors:{}});
 const inline={
  '--paper':c.background,'--surface':c.surface,'--ink':c.text,'--fine':c.border,'--rail':c.sidebar,
  '--railInk':c.sidebarText,'--active':c.navigationActive,'--action':c.button,'--onAction':c.buttonText,
  '--accent':c.accentSurface,'--radius':t.cardRadius,'--control':t.controlRadius,'--line':t.stroke,
  '--heading':t.display,'--weight':t.weight,'--track':t.tracking,
  '--shade':t.shadow.replace('var(--org-border)',c.border).replace('var(--org-accentSurface)',c.accentSurface),
 } as CSSProperties;
 return <span aria-hidden className="style-sample" style={inline}>
  <span className="sample-rail"><b/><i/><i/><i/></span>
  <span className="sample-main">
    <strong>工作台</strong><span>＋ 新建</span>
    <span className="sample-report"><b>活动任务</b><TaskSwatches colors={c}/></span>
  </span>
 </span>;
}

function ColorField({label,value,onChange}:{label:string;value:string;onChange:(hex:string)=>void}){
 const [text,setText]=useState<string>();
 return <div className="color-field"><label>{label}<input type="color" value={value} onChange={e=>{setText(undefined);onChange(e.target.value);}}/></label>
  <input value={text??value} aria-label={label+'色值'} maxLength={7} onChange={e=>{
    const hex=e.target.value;
    setText(hex);
    if(/^#[a-f0-9]{6}$/i.test(hex))onChange(hex.toLowerCase());
  }} onBlur={()=>setText(undefined)}/>
 </div>;
}

const levels:Record<MotionLevel,[string,string]>={
 off:['关闭','操作后立即显示结果。'],
 subtle:['轻量','只保留按钮、输入框和状态变化的颜色反馈。'],
 standard:['标准','弹窗、菜单和标签页切换时平滑过渡。'],
 full:['丰富','页面、卡片和列表都有动效，弹窗和标签页平滑切换。'],
};

function MotionPicker({level,change,busy}:{level:MotionLevel;change:(level:MotionLevel)=>void;busy:boolean}){
 return <section className="motion-picker" aria-label="网页动效">
  <div><h2>网页动效</h2><p aria-live="polite">{levels[level][1]}</p></div>
  <fieldset disabled={busy} aria-label="动效档位">
   {motionLevels.map(key=><label key={key}>
    <input type="radio" name="motion-level" value={key} checked={key===level} onChange={()=>change(key)}/>
    <span>{levels[key][0]}</span>
   </label>)}
  </fieldset>
 </section>;
}

function Editor(settings:AppearanceSettings){
 const {saved,organization,animations,personal,hasOverride}=settings;
 const {refresh,applyAppearance,snapshot}=useOrganizationRuntime();
 const preview=useThemePreview();
 const [draft,setDraft]=useState<AppearanceDraft|null>(null);
 const [tab,setTab]=useState(0);
 const motion=useTabMotion(tab);
 const [status,setStatus]=useState('');
 const [busy,setBusy]=useState(false);
 const value=draft?.follow_organization?{...organization,version:draft.version,follow_organization:true}:draft??saved;
 const {id,adjusted}=themeFor(value);
 const colors={...styles[id].colors,...value.colors};
 const classic=id==='classic'?palettes.find(([,p])=>matches(colors,{...styles.classic.colors,...p}))?.[0]:null;
 const title=id==='classic'?(classic??'经典布局'):styles[id].name;
 const custom=id==='classic'?!classic:!matches(colors,styles[id].colors);
 // An admin editing the organization needs to see its defaults even when using a personal theme.
 const display=draft?.follow_organization?organization:draft??(!personal&&hasOverride?organization:null);
 useLayoutEffect(()=>{
  preview(display);
  return ()=>preview(null);
 },[display,preview]);

 function choose(style:string,colors:Record<string,string>={},motion_level=value.motion_level,allow_personal=value.allow_personal){
  setStatus('');
  // Choosing today's default explicitly also lets a member keep it when the organization changes.
  const same=(personal?hasOverride:allow_personal===saved.allow_personal)&&saved.motion_level===motion_level&&saved.style===style&&
   matches({...styles[style].colors,...saved.colors},{...styles[style].colors,...colors});
  setDraft(same?null:{version:value.version,style,colors,motion_level,allow_personal});
 }
 function reset(){setDraft(null);setStatus('');}
 function follow(){
  setStatus('');
  setDraft({...organization,version:value.version,follow_organization:true});
 }
 async function save(){
  if(!draft||busy||!snapshot?.actor)return;
  setBusy(true);
  try{
   const {allow_personal,follow_organization}=draft;
   const {path,body}=appearanceUpdate(settings,draft);
   const change=personal?{personal_appearance:await patch<PersonalAppearance>(path,body)}:
    {appearance:await patch<OrganizationAppearance>(path,body)};
   applyAppearance(snapshot.actor.id,change);
   if(!personal&&allow_personal&&!saved.allow_personal)void refresh();
   setDraft(null);
   setStatus(personal?(follow_organization?'已恢复跟随组织。':'已保存，仅对你的账号生效。'):
    allow_personal?'已保存，成员可在组织管理中设置个人外观。':'已保存，组织成员将看到新的外观。');
  }catch(e){
   setStatus((e as Error).message);
   if([403,409].includes((e as {status:number}).status))await refresh();
  }
  finally{setBusy(false);}
 }
 const stale=draft&&draft.version!==saved.version;
 function hint(){
  if(stale)return '外观已在别处更新，请取消预览以查看最新设置。';
  if(status)return status;
  if(draft?.follow_organization)return '正在预览组织外观，保存后将随组织设置更新。';
  if(draft)return personal?'正在预览，保存后只对你生效。':'正在预览，保存后将更新组织默认外观。';
  if(personal)return hasOverride?'正在使用个人外观，仅对你的账号生效。':'当前跟随组织，保存自己的风格后仅对你生效。';
  return hasOverride?'这里显示组织默认外观，离开此页后将恢复你的个人外观。':'选择喜欢的风格，即可在当前页面预览。';
 }
 return <div className="style-editor">
  <div className="style-actions">
   <div aria-live="polite"><strong>{title}{custom?' · 已微调':''}</strong>
    <p>{hint()}</p></div>
   <div><Region name="appearance.actions" items={{
    reset:draft&&<button className="btn btn-quiet" disabled={busy} onClick={reset}><RotateCcw size={15}/>取消预览</button>,
    save:<button className="btn btn-primary" onClick={save} disabled={!!stale||!draft||busy}>{busy?'保存中…':'保存外观'}</button>,
   }}/></div>
  </div>
  <Region name="appearance.sections" items={{
  policy:!personal&&<section className="appearance-policy">
   <div><h2 id="personal-title">允许成员设置个人外观</h2>
    <p id="personal-help">开启后，成员可在「组织管理」中选择个人外观。关闭后统一使用组织外观，已保存的个人设置会保留。</p></div>
   <button type="button" role="switch" aria-labelledby="personal-title" aria-describedby="personal-help"
    aria-checked={!!value.allow_personal} disabled={busy} onClick={()=>choose(id,value.colors,value.motion_level,!value.allow_personal)}>
    <span aria-hidden="true"/></button>
  </section>,
  follow:personal&&hasOverride&&<section className="appearance-policy">
   <div><h2>跟随组织外观</h2><p>切换并保存后，将清除你的个人设置，今后自动跟随组织的调整。</p></div>
   <button className="btn btn-quiet" disabled={busy||draft?.follow_organization} onClick={follow}>
    <RotateCcw size={15}/>{draft?.follow_organization?'待保存':'跟随组织'}</button>
  </section>,
  motion:animations&&<MotionPicker level={value.motion_level??'full'} busy={busy} change={level=>choose(id,value.colors,level)}/>,
  styles:<>
  <div ref={motion.tabs} className="style-tabs" role="group" aria-label="外观设置">{tabs.map((label,i)=>
   <button key={label} aria-pressed={i===tab} onClick={()=>{if(i!==tab){motion.capture();setTab(i);}}}>{i===2&&<SlidersHorizontal size={14}/>}{label}{i===tab&&<i className="motion-underline" data-motion-key="active-tab" aria-hidden="true"/>}</button>)}</div>
  <div ref={motion.content}><fieldset disabled={busy} aria-label={tabs[tab]}>
  {tab===0?<div className="style-grid">{Object.entries(styles).map(([key,item])=>
   <button key={key} className="style-choice" data-style={key} aria-pressed={id===key&&(key!=='classic'||matches(colors,styles.classic.colors))} onClick={()=>choose(key)}>
    <Miniature id={key}/>
    <span className="choice-caption"><strong>{item.name}</strong><small>{item.description}</small>
     {id===key&&<span className="style-check"><Check size={15} strokeWidth={3}/></span>}
    </span>
   </button>)}</div>:tab===1?<>
   <p className="muted">沿用经典布局和字体，只更换颜色。</p>
   {groups.map(([group,items])=><section key={group}><h2>{group}</h2><div className="palette-grid">{items.map(([name,p])=>
    <button className="palette-choice" key={name} aria-pressed={classic===name} onClick={()=>choose('classic',p)}>
     <PaletteSample name={name}/>
     {name}{classic===name&&<Check size={16}/>}</button>)}</div></section>)}
  </>:<>
   <p className="muted">选取色块或输入六位色值。调整颜色会保留当前风格的字体和形状。</p>
   {fields.map(([group,entries])=><section key={group}><h2>{group}</h2>
    {taskStates.some(s=>s.color in entries)&&<div className="task-preview" role="group" aria-label="任务状态预览">
     {taskStates.map(s=><span className="task-state-picker" data-task-state={s.key} key={s.key}><i/>{s.short}</span>)}
    </div>}
    <div className="palette-grid">{Object.entries(entries).map(([key,label])=>
     <ColorField key={key} label={label} value={colors[key]} onChange={hex=>choose(id,{...value.colors,[key]:hex})}/>)}</div>
   </section>)}
   <p className="muted">为保证文字清晰，显示时会自动调整对比度。{adjusted.length>0&&'原始色值会保留。'}</p>
  </>}
  </fieldset></div>
  </>
  }}/>
 </div>;
}

export function AppearanceEditor({scope}:{scope:AppearanceScope}){
 const {snapshot,error}=useOrganizationRuntime();
 const personal=scope==='personal';
 const settings=useMemo(()=>snapshot&&appearanceSettings(snapshot,scope),[snapshot,scope]);
 return <Shell title={personal?'个人外观':'组织外观'} className="appearance-page">
  {!snapshot?<p>{error||'正在读取外观…'}</p>:!settings?
   <Empty title={personal?'组织暂未开放个人外观':'仅系统管理员可访问'}/>:
   <Editor key={snapshot.actor?.id} {...settings}/>}
 </Shell>;
}
