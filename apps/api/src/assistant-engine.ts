import {BadRequestException} from '@nestjs/common';
import {Actor} from './security';
import {aiSettings,aiResponse} from './ai-provider';
import {aiRequestMessage} from './ai-retry';
import {assistantManual} from './assistant-manual';
import {operationFields,guideChapters,guideExamples,operationPayload,reviseOperations,fingerprint} from './assistant-contract';
import {featureSettings} from './feature-settings';
import {assistantResources,compactDetail,compactTemplate,titleOf,secretaryDigest} from './assistant-reader';
import {previewPlan} from './assistant-planner';
import {fallbackProject,fallbackEvent} from './assistance';
import {currentSemester} from './semesters';
import {taskPreset,availableTaskPresets} from './task-catalog';
import {validateAssistantHierarchy} from './assistant-hierarchy';
import {planningReference,validatePlanQuality} from './assistant-plan-quality';

const availableOperations=operationFields;
const operation={type:'object',additionalProperties:false,required:['kind','payload_json','evidence'],properties:{kind:{type:'string',enum:Object.keys(availableOperations)},payload_json:{type:'string'},evidence:{type:'string'}}};
const query={type:'object',additionalProperties:false,required:['type','text','project_id','event_id','offset','mine','start','end'],properties:{type:{type:'string',enum:['project','event','task','asset','person','document','template','recycle','overview','activity']},text:{type:'string'},project_id:{type:['string','null']},event_id:{type:['string','null']},offset:{type:'integer'},mine:{type:'boolean'},start:{type:['string','null']},end:{type:['string','null']}}};
const schema={type:'object',additionalProperties:false,required:['public_update','mode','reason','question','answer','choices','targets','operations','selection_scope','queries','chapter','revisions','remaining_goal','assumptions','alternatives'],properties:{
 public_update:{type:'string',description:'面向用户的工作说明，1至2句：基于已经查到的事实说明当前判断或不确定之处，以及本轮将要执行的动作。不是内部推理，不重复状态标签，不宣称未执行的修改已完成。最终答复模式可为空。'},
 mode:{type:'string',enum:['search','guide','inspect','changes','revise','view','answer','clarify','refuse']},reason:{type:'string'},question:{type:'string'},answer:{type:'string'},selection_scope:{type:'string',enum:['single','comparison']},chapter:{type:'string'},remaining_goal:{type:'string'},assumptions:{type:'array',items:{type:'string'}},alternatives:{type:'array',items:{type:'string'}},
 choices:{type:'array',items:{type:'object',additionalProperties:false,required:['id','label','description'],properties:{id:{type:'string'},label:{type:'string'},description:{type:'string'}}}},
 targets:{type:'array',items:{type:'object',additionalProperties:false,required:['type','id'],properties:{type:{type:'string',enum:['project','event','task','asset','person','document']},id:{type:'string'}}}},queries:{type:'array',items:query},operations:{type:'array',items:operation},
 revisions:{type:'array',items:{type:'object',additionalProperties:false,required:['item_id','action','operation'],properties:{item_id:{type:'string'},action:{type:'string',enum:['replace','remove','add']},operation:{anyOf:[operation,{type:'null'}]}}}},
}};
const refusals:Record<string,string>={unrelated:'我可以帮助你查看和维护本系统，这个问题不在系统操作范围内。',delegated_work:'AI 助手仅用于快捷访问和操作系统，不支持代劳完成任务。你可以提供已写好的内容，我帮你保存到对应任务。',unsupported:'这项操作暂未接入助手。我可以先查找对应事项，并提供系统入口。'};

export async function planAssistant(actor:Actor,request:string,assets:any[],report:(message:string,extra?:any)=>Promise<void>,conversation:any={},record:(kind:string,data:any)=>Promise<void>=async()=>{},shouldStop?:()=>Promise<boolean>):Promise<any>{
 if(!(await aiSettings()).api_key)throw new BadRequestException('尚未配置 AI 模型，请由管理员配置；已上传的原文件会保留。');
 const resources=assistantResources(actor,report),inspected=new Map<string,any>(),trace:any[]=[],seen=new Map<string,number>();
 const summaryRequest=/(跟进|汇报|总结|需要注意|本周|这周|上周|进展|概况|整体)/.test(request);
 let researched=false;
 const [projects,settings]=await Promise.all([resources.all('project'),featureSettings()]);
 const {workspace_mode}=settings;
 const catalog=availableTaskPresets(settings.documents);
 const reference={...planningReference,template_catalog:catalog.map(t=>({key:t.key,name:t.name,category:t.category,components:t.components.map((c:any)=>({id:c.id,type:c.type,label:c.label}))}))};
 const dateRule=workspace_mode==='two_level'?'\n当前为二级模式：活动只有一个日期，使用 time_spec.date；不填写 end_date。当天的时刻仍可设置。':'';
 const inputs:any[]=[{role:'system',content:assistantManual+dateRule+'\noperation_contracts='+JSON.stringify(availableOperations)+'\nguide_chapters='+JSON.stringify(Object.keys(guideChapters))+'\nplanning_reference='+JSON.stringify(reference)},
 {role:'user',content:JSON.stringify({request,now:new Date().toISOString(),timezone:'Asia/Shanghai',actor:{id:actor.id,role:actor.role},catalogue:{projects:projects.slice(0,20).map(p=>({id:p.id,name:p.name,semester_label:p.semester_label,is_ended:p.is_ended})),project_total:projects.length,more:'search 可检索全部可见对象及模板，不在此摘要中不代表不存在',unclassified:{project_id:fallbackProject,event_id:fallbackEvent}},attachments:assets,conversation})}];
 const references=()=>[...inspected].map(([key,v])=>({type:key.split(':')[0],id:v.id,title:titleOf(v)}));
 const feedback=(raw:string,data:any)=>{inputs.push({role:'assistant',content:raw},{role:'user',content:JSON.stringify(data)});};
 const typeNames:Record<string,string>={project:'项目',event:'活动节点',task:'任务',asset:'文件',person:'人员',document:'文档',template:'模板',recycle:'回收站',overview:'工作概况',activity:'工作记录'};
 const get=async(type:string,id:string)=>{if(inspected.has(`${type}:${id}`))return inspected.get(`${type}:${id}`);await report(`正在读取${typeNames[type]||'事项'}详情与关联记录`,{activity:'read'});const d=await resources.read(type,id);inspected.set(`${type}:${id}`,d);await report(`已读取${typeNames[type]||'事项'}「${titleOf(d)}」`,{activity:'read',state:'completed'});return d;};
 const notices=(p:any)=>({assumptions:(p.assumptions||[]).slice(0,6),alternatives:(p.alternatives||[]).slice(0,4),remaining_goal:String(p.remaining_goal||'').slice(0,3000)});
 const pageType=['task','event','project'].find(t=>conversation.page_context?.[`${t}_id`]);
 if(pageType){try{const detail=await get(pageType,conversation.page_context[`${pageType}_id`]);inputs.push({role:'user',content:JSON.stringify({current_page:{type:pageType,detail:compactDetail(pageType,detail)},instruction:'这是当前页面的已读取记录，仅作定位线索，以用户意图为准；无需重复 inspect。'})});}catch(e:any){if(e?.status!==403&&e?.status!==404)throw e;}}
 let modelAction='正在理解你的要求，区分项目、活动节点与任务';
 for(let round=0;round<12;round++){
  await report(modelAction,{activity:'analyse'});
  if(JSON.stringify(inputs).length>650000)return {message:'已读取的资料较多，本次先停在这里。请指定优先处理的项目或文件，我会接着处理。',trace,references:references()};
  await record('model_request',{round,input:inputs});
  const modelStarted=Date.now();
  let latestExplanation='';
  const publicUpdates=new Set<string>();const explain=async(text:string)=>{const clean=text.trim().slice(0,700);if(clean&&!publicUpdates.has(clean)){await report(clean,{kind:'commentary',activity:'explain'});publicUpdates.add(clean);latestExplanation=clean;}};
  const response=await aiResponse(actor.id,'assistant_planner',{input:inputs,text:{format:{type:'json_schema',name:'system_operation_plan',strict:true,schema}}},async notice=>{
   if(notice.phase==='connecting')latestExplanation='';
   const action=latestExplanation||modelAction;
   const message=notice.phase==='retry_wait'||notice.phase==='failed'||notice.phase==='connecting'&&notice.attempt>0?`${action} · ${aiRequestMessage(notice)}`:action;
   await report(message,{detail:aiRequestMessage(notice),activity:'analyse',provider:notice,progress_key:`model:${round}:${notice.phase}:${notice.attempt}`});
   if(!notice.heartbeat&&notice.phase!=='waiting')await record('provider_status',{round,...notice});
  },shouldStop,explain);
  const raw=response.output_text||'';await record('model_response',{round,output:raw,duration_ms:Date.now()-modelStarted,input_characters:JSON.stringify(inputs).length});
  try{
   if(raw.length>150000)throw new BadRequestException('返回的计划过长，请缩小本轮操作');
   const p=JSON.parse(raw),key=fingerprint({...p,public_update:undefined});seen.set(key,(seen.get(key)||0)+1);if((seen.get(key)||0)>2)return {message:'相同步骤没有取得新进展。请补充要处理的具体对象，已有草案和文件仍会保留。',trace,references:references()};
   trace.push({round,mode:p.mode});
   if(typeof p.public_update==='string'&&p.public_update.trim()&&['search','inspect','guide','changes','revise'].includes(p.mode))await explain(p.public_update);
   if(p.mode==='search'){
    if(!Array.isArray(p.queries)||!p.queries.length||p.queries.length>6)throw new BadRequestException('每轮提供 1 至 6 个检索条件');
    await report(`正在查找${p.queries.map((q:any)=>`${typeNames[q.type]||'记录'}${q.text?`「${String(q.text).slice(0,70)}」`:''}`).join('、')}`,{activity:'search'});
    const results=[];const records=[];for(const q of p.queries){const result=await resources.search(q);results.push(result);if(q.type==='overview'||q.type==='activity')researched=true;if(['project','event','task'].includes(q.type)&&Number(result.total)>0&&Number(result.total)<=3&&(q.text?.trim()||q.event_id||q.project_id)){for(const item of result.items){if(records.length>=3)break;records.push({type:q.type,detail:compactDetail(q.type,await get(q.type,item.id))});}}}
    const digest=summaryRequest?secretaryDigest(records.map((r:any)=>r.detail)):undefined;await record('tool_result',{round,search:results,records,secretary_digest:digest});await report(`已检索 ${results.map(r=>`${typeNames[r.type]} ${r.total??r.items.length} 项`).join('、')}`,{activity:'search',state:'completed'});modelAction=`正在根据检索结果匹配${records.length?records.map(r=>`「${titleOf(r.detail)}」`).join('、'):'相关事项'}，核对所属项目与活动`;feedback(raw,{search_results:results,records,secretary_digest:digest,instruction:records.length?'records 已含详情和版本，可直接规划，无需重复 inspect。':undefined});continue;
   }
   if(p.mode==='guide'){if(!guideChapters[p.chapter])throw new BadRequestException('请选择已有业务手册章节');await report(`正在核对${({projects:'项目',tasks:'任务模板与组件',events:'活动流程',files:'文件归档',reviews:'审核',documents:'在线文档',people:'人员关联',recovery:'恢复'} as any)[p.chapter]}规则`,{activity:'guide'});modelAction=p.chapter==='tasks'?'正在为已有活动匹配任务模板与组件':'正在结合业务规则整理操作方案';feedback(raw,{chapter:p.chapter,content:guideChapters[p.chapter],examples:guideExamples[p.chapter],...(p.chapter==='tasks'?{templates:(await resources.all('template')).map(compactTemplate)}:{})});continue;}
   if(p.mode==='inspect'){
    if(!Array.isArray(p.targets)||!p.targets.length||p.targets.length>12)throw new BadRequestException('每次读取 1 至 12 个对象');
    const records=[];for(const t of p.targets){let d;try{d=await get(t.type,t.id);}catch(e){if(actor.role!=='admin')throw e;d=await resources.readDeleted(t.type,t.id);inspected.set(`${t.type}:${t.id}`,d);}records.push({type:t.type,detail:compactDetail(t.type,d)});}
    await report(`已读取 ${records.map(r=>titleOf(r.detail)).join('、')}`,{activity:'read',state:'completed'});modelAction=`正在结合「${records.map(r=>titleOf(r.detail)).join('、').slice(0,180)}」的现有内容整理处理方案`;const digest=summaryRequest?secretaryDigest(records.map((r:any)=>r.detail)):undefined;await record('tool_result',{round,records,secretary_digest:digest});feedback(raw,{tool_result:records,secretary_digest:digest,instruction:summaryRequest?'请结合事实按秘书汇报方式回答，区分记录状态、已发生变更和建议，不要平铺字段':undefined});continue;
   }
   if(p.mode==='refuse')return {message:refusals[p.reason]||refusals.unsupported,trace,references:references()};
   if(p.mode==='clarify')return {message:String(p.question||'请补充要处理的具体事项').slice(0,1500),choices:(p.choices||[]).slice(0,6),...notices(p),trace,references:references(),waiting_question:true};
   if(p.mode==='view'||p.mode==='answer'){
    if(p.selection_scope!=='comparison'&&(p.targets||[]).length>1){const grouped=new Map<string,Set<string>>();for(const t of p.targets){const d=inspected.get(`${t.type}:${t.id}`)||await get(t.type,t.id),projectId=t.type==='project'?d.id:d.project_id;if(!projectId)continue;const key=`${t.type}:${titleOf(d)}`;if(!grouped.has(key))grouped.set(key,new Set());grouped.get(key)!.add(projectId);}const ambiguity=[...grouped.values()].find(s=>s.size>1);if(ambiguity)return {message:'找到了不同学期的同名事项，请选择具体一期，也可以一起比较。',choices:[...projects.filter(p=>ambiguity.has(p.id)).slice(0,5).map(p=>({id:p.id,label:`${p.name}（${p.semester_label}，${p.is_ended?'已结束':'进行中'}）`,description:'采用这一期'})),{id:'compare',label:'对比这些项目',description:'一起查看各期资料'}],waiting_question:true,trace,references:references()};}
    const links=[];for(const t of (p.targets||[]).slice(0,12)){const d=inspected.get(`${t.type}:${t.id}`)||await get(t.type,t.id);const href=t.type==='task'?(d.event_id?`/events/${d.event_id}?task=${d.id}`:`/projects/${d.project_id}?task=${d.id}`):`/${({project:'projects',event:'events',asset:'assets',document:'documents',person:'people'} as any)[t.type]}/${t.type==='person'?d.person_id||d.id:d.id}`;links.push({label:titleOf(d),href,target_type:t.type,target_id:d.id});}
    if(!researched&&!inspected.size&&!conversation.continuation&&!conversation.prior_runs?.length)throw new BadRequestException('回答系统事实前，请先检索并读取相关记录；无法定位时请澄清');
    return {message:String(p.answer||'已找到相关内容，可以直接打开查看。').slice(0,8000),links,...notices(p),trace,references:references()};
   }
   if(p.mode!=='changes'&&p.mode!=='revise')throw new BadRequestException('请使用已开放的检索、读取、规划或澄清模式');
   let operations=p.operations;
   if(p.mode==='revise'){if(!conversation.draft)throw new BadRequestException('没有指定可修订的草案，请生成新草案');operations=reviseOperations(conversation.draft.operations,p.revisions);}
   else if(conversation.draft_explicit)throw new BadRequestException('当前正在修订草案，请使用 revise，仅调整用户要求的条目');
   if(!Array.isArray(operations)||operations.length>50||(!operations.length&&!conversation.draft))throw new BadRequestException('本次草案需包含 1 至 50 项操作');
   const counts=['project','event','task'].map(type=>({type,count:operations.filter((op:any)=>op.kind.startsWith(`${type}.`)).length})).filter(x=>x.count);
   await report(`正在核对${counts.map(x=>`${x.count} 项${typeNames[x.type]}变更`).join('、')||'资料变更'}的所属层级`,{activity:'hierarchy'});
   for(const op of operations){const payload=operationPayload(op);
    if(op.kind==='project.create'){const term={...currentSemester(),...payload},duplicate=projects.find(p=>p.name.trim()===String(payload.name||'').trim()&&p.semester_year===term.semester_year&&p.semester_season===term.semester_season);if(duplicate)throw new BadRequestException(`该学期已有同名项目「${duplicate.name}」，请先读取并优先更新它；确需另建时询问一个可区分的名称`);}
    if(op.kind==='task.create'&&!taskPreset(payload.template_key))throw new BadRequestException('请检索当前模板目录并使用实际 template_key，不得编造任务模板');
   }
   for(const op of operations){
    const payload=operationPayload(op),type=op.kind==='asset.attach'?'task':op.kind.split('.')[0];
    if(payload.target_id&&!inspected.has(`${type}:${payload.target_id}`)){
     const d=op.kind.endsWith('.restore')?await resources.readDeleted(type,payload.target_id):await get(type,payload.target_id);
     inspected.set(`${type}:${payload.target_id}`,d);
    }
    for(const relation of ['project','event','task','asset']){
     const id=payload[`${relation}_id`];
     if(!id)continue;
     // This catalog destination is created inside createTask, including in the rollback-only preview.
     if(relation==='event'&&op.kind==='task.create'&&payload.project_id===fallbackProject&&id===fallbackEvent){
      resources.known.event.add(id);
      continue;
     }
     await get(relation,id);
    }
   }
   const answeredQuestion=(conversation.prior_runs||[]).find((r:any)=>r.id===conversation.reply_to);
   const chosen=answeredQuestion?.result?.choices?.find((c:any)=>c.id===conversation.choice_id);
   const confirmedNodeQuestion=chosen&&/(?:独立|单独|作为).*(?:活动|节点)/.test(chosen.label)?String(answeredQuestion.question||''):'';
   validatePlanQuality(operations,request,catalog);
   validateAssistantHierarchy(operations,inspected,[...(conversation.prior_runs||[]).map((r:any)=>r.input?.text||''),request].join('\n'),confirmedNodeQuestion);
   // Only resolve referenced files; listing the entire library also reparses unrelated work.
   const fileIds=new Set<string>();const collectFiles=(v:any)=>{if(!v||typeof v!=='object')return;for(const [key,value] of Object.entries(v)){if(key==='asset_id'&&typeof value==='string')fileIds.add(value);else if(key==='asset_ids'&&Array.isArray(value))value.forEach(id=>fileIds.add(String(id)));else if(typeof value==='object')collectFiles(value);}};
   for(const op of operations){const payload=operationPayload(op);collectFiles(payload);if(payload.insert_before_event_id)await get('event',payload.insert_before_event_id);}
   for(const d of inspected.values())collectFiles(d.workspace);
   const accounts=await resources.all('person'),files=[];for(const id of fileIds)files.push(await resources.fileMetadata(id));
   const evidence=[request,conversation.draft?.evidence||'',...(conversation.prior_runs||[]).map((r:any)=>r.input?.text||''),...assets.map(a=>a.title+'\n'+a.text)].join('\n');
   await report(`正在预演 ${operations.length} 项修改：核对权限、截止日期和关联影响（尚未写入）`,{activity:'preview'});
   const previewStarted=Date.now();const suggestions=await previewPlan(actor,operations,inspected,resources.known,accounts,files,evidence);await record('preview_timing',{duration_ms:Date.now()-previewStarted,operation_count:operations.length});
   await report(`已核对 ${suggestions.length} 项修改，正在按项目、活动和任务整理审批内容`,{activity:'approval'});
   return {suggestions,message:String(p.answer||'已整理好修改草案，可以直接修改条目，或告诉我哪里需要调整。'),...notices(p),trace,references:references(),operations,revising:p.mode==='revise'};
  }catch(error:any){
   if(error?.message==='ASSISTANT_CANCELLED')throw error;
   const message=error instanceof SyntaxError?'模型返回的 JSON 格式无效':error.message||'操作校验失败';await record('validation_error',{round,message});
   // A concurrent edit can invalidate an earlier snapshot in this same run.
   resources.clearDetails();inspected.clear();
   if(error.status===403)return {failed:true,message:`当前账号不能执行这一步：${message}。其余草案尚未写入，可以调整要求后继续。`,trace,references:references()};
   await report(message.startsWith('层级校验')?'层级校验发现活动与任务的归属不清，正在修正方案；尚未写入任何修改':error.status===400||error instanceof SyntaxError?`草案尚未写入，正在修正校验问题：${message.slice(0,220)}`:'草案尚未写入，正在重新核对关联关系和操作参数',{activity:message.startsWith('层级校验')?'hierarchy':'preview'});
   modelAction=message.startsWith('层级校验')?'正在修正活动与任务的归属，避免把待办拆成多个活动':'正在根据校验结果修正草案，保留未受影响的内容';
   feedback(raw,{validation_error:message,instruction:'根据真实错误修正或重新读取。不要重复失败调用，不扩大用户意图。信息不足时询问并给出合理选项。'});
  }
 }
 return {message:'本次处理达到步骤上限，尚未执行修改。已查到的记录会保留在会话中，可以补充优先事项后继续。',trace,references:references()};
}
