import {BadRequestException} from '@nestjs/common';
import {catalog} from './task-catalog';
import {operationPayload} from './assistant-contract';

export const hierarchyRules=`系统层级（规划前必须遵守）：
project 是按学期开展的一整项工作，例如新骨营；event 是项目内的一场活动或阶段节点，例如开营仪式、前期准备；task 是该活动下要准备、联系、记录或归档的事项，例如主持人、海报、通知、签到表。task 下才是上传文件、文字记录、送审等组件。
一个活动的多项待办必须放进同一个 event，不能因为待办有独立负责人、ddl、文件或在资料里单独成章就各建一个 event。文件夹、文档标题、清单行也不是活动的证据。流程中的发言、签到等环节通常放 event.agenda；准备签到表/联系发言人是 task。
只有独立活动或项目阶段才使用 event.create。普通节点可无时间，有无时间不能用于区分 event 和 task。先复用所属项目里的实际 event，再在其中复用/创建 task；新 event 的多任务用同一个 event_ref。新任务必须指定 event_id/event_ref，不能悬空挂在项目上。
现实表述“开营仪式要准备海报、主持人和签到表”对应一个开营仪式 event 和三个 task，而非三个 event。资料只列待办且找不到所属活动时先询问或采用系统的未分类 project/event，不为每条待办虚构活动。用户明确要求把某内容作为活动/节点时尊重其自定义用法；无法分清时给出“同一活动下的任务 / 独立活动节点”的简短选择。`;

const normalize=(s:string)=>s.replace(/[\s“”「」【】《》"'：:，,。·_-]/g,'').toLowerCase();
const taskStem=(s:string)=>normalize(s).replace(/(?:活动|节点|事项|event)$/,'').replace(/^(?:准备|制作|联系|确认|确定|安排|收集|提交|打印|上传|编写|撰写|完成|租借|采购|设计)+/,'').replace(/(?:准备|制作|联系|确认|安排|收集|提交|上传|编写|撰写|设计|工作|任务)$/,'');
const escapeRegex=(s:string)=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
function explicitlyRequestedNode(intent:string,title:string){
 const name=escapeRegex(normalize(title));
 // Match the user's explicit structural instruction, never a generic mention of an activity.
 for(const sentence of intent.split(/[。；;\n!?！？]/).reverse()){
  const text=normalize(sentence);
  if(!text.includes(normalize(title)))continue;
  if(/不要|不应|不能|别把|不是/.test(text)||/(?:作为|改为|设为|是)(?:一个)?任务/.test(text))return false;
  if(new RegExp(`(?:新建|创建|新增|添加|设立)(?:一个|一个叫|名为|叫|一个名为)?(?:活动|节点|event)(?:叫|名为|名称为)?${name}(?:$|[，,]|并|放|归|，)`, 'i').test(text)
   ||new RegExp(`(?:新建|创建|新增|添加|设立)(?:一个|名为|叫|一个叫|一个名为)?${name}(?:的)?(?:活动|节点|event)`, 'i').test(text)
   ||new RegExp(`(?:将|把)${name}(?:作为|设为|设置为|单独建成|建成)(?:一个|独立的|独立)?(?:活动|节点|event)`, 'i').test(text))return true;
 }
 return false;
}
/** Conservative semantic guard: repair high-confidence task-as-event mistakes, not a ban on custom milestones. */
export function validateAssistantHierarchy(operations:any[],inspected:Map<string,any>,userIntent:string,confirmedNodeQuestion=''){
 for(const op of operations){const p=operationPayload(op);
  if(op.kind==='task.create'&&!p.event_id&&!p.event_ref)throw new BadRequestException('层级校验：新任务必须归入一个 event。先查找或确认所属活动，使用 event_id/event_ref；无法分类时使用未分类项目下的未分类活动。不要把待办事项升格成活动。');
  if(op.kind!=='event.create')continue;
  const title=String(p.canonical_name||''),stem=taskStem(title);if(!stem||explicitlyRequestedNode(userIntent,title)||confirmedNodeQuestion.includes(title))continue;
  const source=p.project_ref&&operations[p.project_ref-1];
  const existing=inspected.get(`project:${p.project_id}`)||(source?.kind?.startsWith('project.')?{name:operationPayload(source).name}:null);
  let scoped=normalize(title);for(const scope of [existing?.name,...(existing?.events||[]).map((e:any)=>e.canonical_name)]){if(scope&&scoped.startsWith(normalize(scope)))scoped=scoped.slice(normalize(scope).length);}
  const template=catalog.find(t=>t.name!=='空白任务'&&!['initiation','closure','defense','work-report','meeting-minutes'].includes(t.key)&&[stem,taskStem(scoped)].includes(taskStem(t.name)));
  const task=(existing?.tasks||[]).find((t:any)=>normalize(t.title)===normalize(title));
  if(!template&&!task)continue;
  throw new BadRequestException(`层级校验：「${title}」匹配${template?`任务模板「${template.name}」（template_key=${template.key}）`:'该项目的已有任务'}，通常是活动内的任务，不是独立 event。请复用或确认所属活动，把此项改为 task.create/task.update，并修正相关引用；同一活动的其它待办也应放在该活动下。不要擅自改名以绕过校验。如果用户确实想建独立节点，请提出简短选择让用户确认。`);
 }
}
