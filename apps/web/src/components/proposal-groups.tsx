'use client';
import {Fragment,ReactNode} from 'react';
import {Check,X} from 'lucide-react';
import {groupProposal,mergedRows,ChangeGroup,DiffRow} from '@/lib/proposal-groups';
import {assistantDisplayText as text} from '@/lib/assistant-display';
import {proposalRows} from './proposal-content';
import {ApprovalValue} from './approval-value';
import {rowSection} from '@/lib/approval-values';
import {ApprovalInlineField} from './approval-inline-field';
import type {DraftField} from '@/lib/proposal-groups';
const state=(status:string)=>status.includes(':completed')?'已执行':status.includes(':conflicted')?'需重新核对':status.startsWith('accepted:')?'已选择':status.startsWith('rejected:')?'不采用':'待确认';
export function ProposalGroups({items,busy,decide,renderItem,onSave}:{items:any[];busy:boolean;decide:(items:any[],decision:string)=>void;renderItem:(item:any,showDiff:boolean)=>ReactNode;onSave?:(edit:DraftField,value:any)=>Promise<void>}){
 const editable=(row:DiffRow,content:ReactNode)=>row.edit&&onSave?<ApprovalInlineField key={`${row.edit.item_id}:${row.edit.field}`} label={row.label} edit={row.edit} onSave={onSave} disabled={busy}>{content}</ApprovalInlineField>:content;
 const title=(groups:ChangeGroup[],name:string)=>{const row=mergedRows(groups.flatMap(g=>g.items),proposalRows).findLast(r=>['项目名称','活动名称','任务名称'].includes(r.label)&&r.edit);return row?editable(row,text(name)):text(name);};
 const renderGroup=(group:ChangeGroup)=>{
  const allRows=mergedRows(group.items,proposalRows),statuses=new Set(allRows.map(r=>r.status)),pending=group.items.filter(i=>i.execution_status==='pending');
  const created=/\.(create|copy)$/.test(group.items[0]?.kind)&&statuses.size===1&&!group.items.some(i=>i.kind.endsWith('.delete'));
  const rows=allRows.filter(r=>!(created&&['任务名称','项目名称','活动名称'].includes(r.label)));
  const bulk=pending.length>1&&pending.every(i=>i.risk_level!=='high');
  const primary=rows.filter(r=>!(r.isNew&&(['未设置','未关联','无','暂无上传','暂无节点','暂无流程','尚未送审'].includes(r.after)||r.label.endsWith(' · 组件类型')||(r.label.endsWith(' · 状态')&&['待办','暂不考虑'].includes(r.after))||(['历史模板','名称暂定'].includes(r.label)&&r.after==='否')))),secondary=rows.filter(r=>!primary.includes(r));
  const renderRow=(row:DiffRow,i:number)=><div className={`ai-group-row ${row.isNew?'is-new-value':''}`} key={`${row.edit?.item_id||''}:${row.label}:${i}`}><span className="ai-group-field">{text(row.label.includes(' · ')?row.label.slice(row.label.lastIndexOf(' · ')+3):row.label)}{statuses.size>1&&<small>{state(row.status||'')}</small>}</span>{!row.isNew&&<><div className="ai-group-before" aria-label="修改前"><ApprovalValue row={row} side="before"/></div><span className="ai-group-arrow" aria-hidden>→</span></>}<div className="ai-group-after" aria-label="修改后">{editable(row,<ApprovalValue row={row} side="after"/>)}</div></div>;
  const sections=[...new Set(primary.map(rowSection))];
  return <section className={`ai-object-group ai-object-${group.type}`} key={group.key} aria-label={`${group.type==='task'?'任务：':''}${text(group.name)}`}>
   {(group.type!=='project'&&group.type!=='event'||created||statuses.size===1&&state(allRows[0]?.status||'')!=='待确认')&&<header><h5>{created&&<span className="ai-create-label">新增</span>}{!['project','event'].includes(group.type)&&title([group],group.name)}</h5>{statuses.size===1&&state(allRows[0]?.status||'')!=='待确认'&&<span>{state(allRows[0]?.status||'')}</span>}</header>}
   <div className="ai-group-diff">{sections.map(section=><section className="approval-field-section" key={section}>{primary.some(r=>rowSection(r)===section&&r.label.includes(' · '))&&<h6>{text(section)}</h6>}{primary.filter(r=>rowSection(r)===section).map(renderRow)}</section>)}{!!secondary.length&&<details className="ai-group-details"><summary>其他设置</summary>{secondary.map((row,i)=><Fragment key={i}>{row.label.includes(' · ')&&<small>{text(rowSection(row))}</small>}{renderRow(row,i)}</Fragment>)}</details>}</div>
   {bulk&&<div className="ai-group-decisions"><button disabled={busy} aria-pressed={pending.every(i=>i.review_status==='accepted')} onClick={()=>decide(pending,'accepted')}><Check size={13}/>采用</button><button disabled={busy} aria-pressed={pending.every(i=>i.review_status==='rejected')} onClick={()=>decide(pending,'rejected')}><X size={13}/>不采用</button></div>}
   {group.items.length===1?renderItem(group.items[0],false):<details className="ai-group-details" open={pending.some(i=>i.risk_level==='high')||undefined}><summary>操作明细</summary>{group.items.map(item=><Fragment key={item.id}>{renderItem(item,true)}</Fragment>)}</details>}
  </section>;
 };
 return <div className="ai-project-groups">{groupProposal(items).map(project=><section className="ai-project-group" key={project.key}><header><div><h3>{title(project.groups.filter(g=>g.type==='project'),project.name)}</h3></div>{project.semester&&<span>{project.semester}</span>}</header>{project.groups.map(renderGroup)}{!!project.events.length&&<div className="ai-event-timeline">{project.events.map(event=><section className="ai-event-group" key={event.key} aria-label={`活动节点：${text(event.name)}`}><span className="ai-event-node" aria-hidden="true"/><h4>{title(event.groups.filter(g=>g.type==='event'),event.name)}</h4><div className="ai-event-contents">{event.groups.map(renderGroup)}</div></section>)}</div>}</section>)}</div>;
}
