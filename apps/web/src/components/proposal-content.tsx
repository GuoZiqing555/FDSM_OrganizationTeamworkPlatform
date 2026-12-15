import {ApprovalInlineField} from './approval-inline-field';
import type {DraftField} from '@/lib/proposal-groups';
import {ApprovalValue} from './approval-value';
import type {DiffRow} from '@/lib/proposal-groups';
const labels:Record<string,string>={name:'项目名称',canonical_name:'活动名称',title:'任务名称',notes:'文字记录',workspace:'任务设置',time_spec:'活动时间',location_spec:'活动地点',deadline_spec:'截止日期',owner_org_unit:'负责部门',display_name:'姓名',role_key:'岗位',asset_id:'文件',target_id:'目标',project_id:'所属项目',event_id:'所属活动',state:'任务状态',assignee_ids:'负责人'};
const states:Record<string,string>={todo:'待办',in_progress:'正在进行',done:'已完成',not_needed:'暂不考虑'};
function value(v:any):string{if(v==null||v==='')return '未设置';if(Array.isArray(v))return v.map(value).join('、')||'无';if(typeof v==='object')return Object.entries(v).map(([k,x])=>`${labels[k]||k}：${value(x)}`).join('；');return states[v]||String(v);}
export function proposalRows(item:any){
 const p=item.payload||{},preview=p.preview;
 let rows:DiffRow[]=preview?.rows||[];
 if(!preview){const patch=p.patch||Object.fromEntries(Object.entries(p).filter(([key])=>!['before','context','base_entity_version','target_ref','project_ref','event_ref'].includes(key)));
  rows=Object.entries(patch).map(([key,v])=>({label:labels[key]||key,before:item.kind.endsWith('.create')?'未创建':p.before?.[key]===undefined?'以当前系统记录为准':value(p.before[key]),after:item.kind.endsWith('.delete')?'移入回收站':value(v)}));
 }
 return rows;
}
export function ProposalContent({item,onSave,busy=false}:{item:any;onSave?:(edit:DraftField,value:any)=>Promise<void>;busy?:boolean}){
 const creating=/\.(create|copy)$/.test(item.kind),rows=proposalRows(item).filter(r=>!(creating&&['任务名称','项目名称','活动名称'].includes(r.label))),p=item.payload||{},path=p.preview?.path||[p.context?.project_name,p.context?.event_name,p.context?.task_title].filter(Boolean);
 const renderRow=(row:typeof rows[number],i:number)=><div className="ai-diff-field" key={`${row.label}-${i}`}><span className="proposal-diff-label">{row.label}</span><div className={`proposal-diff-row ${row.before==='未创建'?'is-new-value':''}`}>{row.before!=='未创建'&&<><div className="proposal-diff-cell before"><ApprovalValue row={row} side="before"/></div><span className="proposal-diff-arrow" aria-hidden="true">→</span></>}<div className="proposal-diff-cell after">{row.edit&&onSave?<ApprovalInlineField label={row.label} edit={row.edit} onSave={onSave} disabled={busy}><ApprovalValue row={row} side="after"/></ApprovalInlineField>:<ApprovalValue row={row} side="after"/>}</div></div></div>;
 return <div className="proposal-change"><div className="proposal-path">{path.length?path.join(' › '):item.label}</div>
  {rows.slice(0,4).map(renderRow)}{rows.length>4&&<details className="ai-more-changes"><summary>更多变化</summary>{rows.slice(4).map(renderRow)}</details>}
 </div>;
}
export function ProposalEditor({payload,onChange}:{payload:any;onChange:(value:any)=>void}){return <label>任务名称<input value={payload.title||''} minLength={2} maxLength={100} onChange={e=>onChange({...payload,title:e.target.value})}/></label>}
