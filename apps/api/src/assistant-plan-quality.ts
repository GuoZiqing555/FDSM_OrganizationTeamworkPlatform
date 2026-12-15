import {BadRequestException} from '@nestjs/common';
import {catalog} from './task-catalog';
import {operationPayload} from './assistant-contract';
import {validateTime} from './task-features';

// Always present, even when the model skips the optional business manual.
export const planningReference={
 event_fields:{time_spec:{date:{value:'YYYY-MM-DD 或 null',certainty:'confirmed | tentative | unknown'},end_date:{value:'YYYY-MM-DD 或 null',certainty:'confirmed | tentative | unknown'},time_of_day:{start:'HH:mm 或 null',end:'HH:mm 或 null',certainty:'confirmed | tentative | unknown'},timezone:'Asia/Shanghai',original_text:'原话（不能代替结构化日期）'},location_spec:{value:'地点文字或 null',certainty:'confirmed | tentative | unknown'}},
 template_catalog:catalog.map(t=>({key:t.key,name:t.name,category:t.category,components:t.components.map((c:any)=>({id:c.id,type:c.type,label:c.label}))})),
};
const object=(v:any)=>!!v&&typeof v==='object'&&!Array.isArray(v);
function certainty(part:any,label:string){
 if(!object(part))throw new BadRequestException(`活动信息校验：${label}必须使用对象格式，请按 event_fields 修正，不能丢弃原文的具体值`);
 const hasValue=!!(part.value||part.start||part.end);
 if(part.certainty===undefined)part.certainty=hasValue?'confirmed':'unknown';
 if(!['confirmed','tentative','unknown'].includes(part.certainty)||hasValue&&part.certainty==='unknown'||!hasValue&&part.certainty==='confirmed')throw new BadRequestException(`活动信息校验：${label}的具体值和确定程度矛盾。已给出具体值时保留它，并按原文选择 confirmed 或 tentative；不要写成 unknown`);
}
export function normalizeEventFields(patch:any){
 if(patch.time_spec!==undefined){const t=patch.time_spec;
  if(!object(t))throw new BadRequestException('活动信息校验：time_spec 必须是对象');
  if(Object.keys(t).some(k=>!['date','end_date','time_of_day','timezone','original_text','mode','not_needed'].includes(k)))throw new BadRequestException('活动信息校验：时间字段格式错误，日期放 date.value，时刻放 time_of_day.start/end；请保留原文的具体时间重新填写');
  for(const key of ['date','end_date','time_of_day'])if(t[key]!==undefined){certainty(t[key],key);const allowed=key==='time_of_day'?['start','end','certainty']:['value','certainty'];if(Object.keys(t[key]).some(k=>!allowed.includes(k)))throw new BadRequestException(`活动信息校验：${key} 包含未知字段，请使用 event_fields 格式`);}
  validateTime(t);
 }
 if(patch.location_spec!==undefined){certainty(patch.location_spec,'地点');if(Object.keys(patch.location_spec).some(k=>!['value','certainty','original_text'].includes(k)))throw new BadRequestException('活动信息校验：地点写在 location_spec.value');}
 return patch;
}
const clean=(s:string)=>s.replace(/[\s“”「」【】《》"']/g,'');
function explicitName(intent:string,title:string){
 const escaped=clean(title).replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
 return new RegExp(`(?:名为|命名为|名称为|名字叫|改名为|改成|标题为|叫)${escaped}(?:[，。；;]|$|的?任务)`).test(clean(intent));
}
/** High-confidence checks only. Ambiguous natural language stays with the planner, never auto-rewritten. */
export function validatePlanQuality(operations:any[],request:string,templates=catalog){
 const eventCreates=operations.filter(o=>o.kind==='event.create');
 for(const op of operations){const p=operationPayload(op);
  if(op.kind==='event.create'||op.kind==='event.update'){
   const patch=p.patch||p;normalizeEventFields(patch);
   // Only test short, scoped event-creation evidence. An update may legitimately only rename it.
   if(op.kind==='event.create'){
    const evidence=String(eventCreates.length===1&&request.length<=600&&request.includes(p.canonical_name)?request:op.evidence||'');
    const scoped=evidence.length<=600&&!eventCreates.some(other=>other!==op&&evidence.includes(operationPayload(other).canonical_name));
    if(scoped){
     const missing:string[]=[];
     // Avoid treating a task deadline / a previous edition as the new activity's date.
     const activityText=evidence.split(/[\n。；;]/).filter(s=>!/(?:截止|ddl|deadline|之前|去年|往年|上次|去年|取消|不再|不要)/i.test(s)).join(' ');
     if(/(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}月\d{1,2}[日号])/.test(activityText)&&!patch.time_spec?.date?.value)missing.push('日期');
     if(/(?:\d{1,2}[:：]\d{2}|(?:上午|下午|晚上|早上|中午)?[一二三四五六七八九十\d]{1,3}点(?:半|\d{1,2}分)?)/.test(activityText)&&!patch.time_spec?.time_of_day?.start)missing.push('具体时刻');
     if(/(?:地点|地址|场地)(?:定为|确定为|为|是|在|[:：])\s*[^，。；;\s]{2,}/.test(activityText)&&!/(?:地点|地址|场地)[^，。；;]{0,6}(?:待定|未定|待确认|没确定|另行通知)/.test(activityText)&&!patch.location_spec?.value)missing.push('地点');
     if(missing.length)throw new BadRequestException(`活动信息校验：原文已有${missing.join('、')}，但新活动「${p.canonical_name}」未填入对应字段。请按该活动的原文补齐 time_spec/location_spec，不要把具体信息只放入说明。若原文同时含多个安排，请核对归属或向用户澄清`);
    }
   }
   op.payload_json=JSON.stringify(p);if(op.payload)op.payload=p;
  }
  if(op.kind==='task.create'){
   const template=templates.find(t=>t.key===p.template_key),title=String(p.title||template?.name||'');
   const custom=explicitName(request,title)||/(?:使用|用|创建|新建).{0,10}空白任务/.test(request);
   if(custom)continue;
   const matches=templates.filter(t=>t.category!=='模板'&&!t.key.startsWith('blank-')&&title.includes(t.name)).sort((a,b)=>b.name.length-a.name.length);
   // Don't guess between multiple independently named resources such as “试卷和答辩”.
   const candidates=matches.filter(t=>!matches.some(other=>other!==t&&other.name.length>t.name.length&&other.name.includes(t.name)));
   const expected=candidates.length===1?candidates[0]:undefined;
   if(expected&&(p.template_key!==expected.key||title!==expected.name))throw new BadRequestException(`任务模板校验：「${title}」可使用现有「${expected.name}」（template_key=${expected.key}），标题保持「${expected.name}」。具体要求请放到该任务的文字组件；可用 component_changes 增加文字组件。不要因此另建空白任务或扩写标题。仅在用户明确指定自定义名称时保留自定义名称`);
  }
 }
}
