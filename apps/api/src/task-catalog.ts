
export const component=(id:string,type:string,label:string)=>({id,type,label,state:'todo',text:'',assignee_ids:[] as string[],asset_ids:[] as string[]});
const labels:Record<string,Record<string,string>>={
 notice:{text:'通知内容',upload:'附件'},registration:{text:'报名链接',upload:'报名二维码'},
 plan:{upload:'策划文档'},post:{text:'推送链接',upload:'推送附件'},news:{upload:'通讯稿件'},
 expense:{upload:'报销凭证'},upload:{upload:'活动照片'},poster:{upload:'海报文件'},
 namecards:{upload:'席卡文件'},lecturer:{text:'授课人信息'},leaders:{text:'出席名单'},
 file:{upload:'上传文件'},note:{text:'文字记录'},
 'work-report':{text:'报告内容',upload:'报告附件'},'meeting-minutes':{text:'纪要内容',upload:'纪要附件'},
};
export function templateComponentLabel(key:string,name:string,type:string){
 return labels[key]?.[type]||({text:`${name}信息`,upload:`${name}文件`,download:'参考资料',check:`准备${name}`,date:'活动日期',time:'活动时间',review:'送审',document:'在线文档'} as Record<string,string>)[type];
}
const t=(key:string,name:string,category:string,types:string[]=['text'],extra:any={})=>({key,name,category,group:['前期准备','物料','人员','后期'].includes(category)?'常用':null,description:types.map(x=>({text:'文字记录',upload:'上传文件',download:'参考文件',check:'完成标记',date:'日期',time:'具体时间',document:'在线文档'} as any)[x]).join('、'),features:{upload:types.includes('upload'),download:types.includes('download')},complete_on_upload:types.includes('upload'),steps:[],components:types.map((type,i)=>component(`${key}-${i}`,type,({text:'文本内容',upload:'上传文件',download:'参考文件',check:'是否完成',date:'活动日期',time:'活动时间',document:'在线文档'} as any)[type])),...extra});
const presets=[
 t('file','上传文件','模板',['upload']),t('note','上传文字','模板'),t('document','在线文档','模板',['document']),
 // Keys persist in tasks and project templates. Never derive them from display order.
 ...[['blank-1','基本'],['blank-2','前期准备'],['blank-3','物料'],['blank-4','人员'],['blank-5','后期']]
  .map(([key,category])=>t(key,'空白任务',category,['text'],{components:[component(key+'-text','text','上传文字')]})),
 t('date','日期','基本',['date']),t('time','具体时间','基本',['time']),
 t('venue','地点','基本',[],{description:'与活动地点同步'}),
 t('plan','策划案','前期准备',['upload']),t('registration','报名链接','前期准备',['text','upload']),t('notice','通知','前期准备',['text','upload']),
 t('outreach','对外联络','前期准备',['text'],{group:'特殊'}),t('initiation','立项','前期准备',['text','upload'],{group:'特殊'}),
 t('work-report','工作报告','前期准备',['text','upload'],{group:'特殊'}),
 t('insurance','保险','前期准备',['text'],{group:'特殊'}),t('filing','备案','前期准备',['text'],{group:'特殊'}),t('transport','交通','前期准备',['text'],{group:'特殊'}),t('accommodation','住宿','前期准备',['text'],{group:'特殊'}),
 t('security','保卫处审批','前期准备',[],{group:'特殊',deadline_mode:'previous_workday',warning:'需要领导签字与学院盖章，在非工作日无法进行，务必提前处理。若错过时间，可以在 ehall 上采用线上审批的方法（这意味着打扰领导休息，尽量不要这样）。',components:[component('approval-form','download','下载审批表'),...['打印审批表','学院领导签字与盖章','打印报送保卫处盖章'].map((s,i)=>component(`approval-${i}`,'check',s))]}),
 ...[
  ['material-0','PPT','upload'],['namecards','席卡','upload'],['material-2','矿泉水','check'],
  ['material-3','HDMI和转接头','check'],['material-4','麦克风','check'],['material-5','签到表','upload'],
  ['material-6','主持稿','upload'],['material-7','抢答器','check','特殊'],['material-8','举牌','check','特殊'],
  ['poster','海报','upload'],['material-10','领导致辞','upload'],['material-11','易拉宝','upload'],
  ['material-12','横幅','upload','特殊'],['material-13','党徽','check','特殊'],['material-14','团徽','check','特殊'],
  ['material-15','课酬单','upload','特殊'],['material-16','礼品','check','特殊'],['material-17','证书','upload','特殊'],
 ].map(([key,name,type,group='常用'])=>t(key,name,'物料',[type],{group,...(key==='poster'?{portfolio:'design'}:{})})),
 t('material-drinks','饮料','物料',['check'],{group:'特殊'}),t('material-snacks','零食','物料',['check'],{group:'特殊'}),t('material-meal','工作餐','物料',['check'],{group:'特殊'}),
 ...[
  ['lecturer','授课人'],['leaders','出席领导老师'],['person-2','摄影师'],['person-3','场记'],['person-4','机动人员'],
  ['person-5','主持人'],['person-6','分享人员'],['person-7','监考人员','特殊'],['person-8','签到表管理员'],['person-9','领队','特殊'],
 ].map(([key,name,group='常用'])=>t(key,name,'人员',['text'],{group})),
 t('person-little-red','小红人','人员',['text'],{group:'特殊'}),t('person-volunteer','志愿者','人员',['text'],{group:'特殊'}),t('person-interviewee','受访者','人员',['text'],{group:'特殊'}),
 ...[
 ['material-exam','试卷','upload'],['material-scores','得分表','upload'],['material-paper','稿纸','check'],['material-stationery','文具','check'],['material-games','小游戏','text'],['material-app','APP','text'],['material-headphones','耳机','check'],['material-earplugs','耳塞','check'],['material-kt','KT板','check'],['material-drone','无人机','check'],
 ].map(([key,name,type])=>t(key,name,'物料',[type],{group:'特殊'})),
 // Saved text tasks still resolve by key. Offer only the checklist in the picker.
 t('material-youth-committee','团徽','物料',['text'],{listed:false,group:'特殊'}),
 t('material-clicker','翻页笔','物料',['check']),t('material-board','展板','物料',['check']),
 t('material-camera','相机','物料',['check']),
 ...[['person-scorekeeper','记分员'],['person-technician','技术人员'],['person-drone-pilot','无人机飞手'],['person-competitor','比赛选手']].map(([key,name])=>t(key,name,'人员',['text'],{group:'特殊'})),
 t('person-mover','搬运人员','人员',['text']),
 ...[['defense','答辩'],['video','视频'],['closure','结项']].map(([key,name])=>t(key,name,'后期',['text','upload'],{group:'特殊'})),
 t('meeting-minutes','会议纪要','后期',['text','upload'],{group:'特殊'}),
 t('expense','上传报销材料','后期',['upload']),t('post','推送','后期',['text','upload'],{steps:['分配人员','初版并送审','审核人审核','修改并送审','通过','转存观远账号']}),t('news','通讯稿','后期',['upload']),t('upload','上传照片','后期',['upload'],{auto_after_event:true,complete_on_upload:true,portfolio:'photography'}),
];
for(const preset of presets){
 if(['venue','security'].includes(preset.key)||preset.key.startsWith('blank-'))continue;
 for(const c of preset.components)c.label=templateComponentLabel(preset.key,preset.name,c.type);
}

const byKey=new Map<string,typeof presets[number]>(presets.map(preset=>[preset.key,preset]));
if(byKey.size!==presets.length)throw new Error('任务预设标识重复');
export const taskPreset=(key:string)=>byKey.get(key);
export const catalog=presets.filter(preset=>preset.listed!==false);
export const availableTaskPresets=(documents:boolean)=>catalog.filter(preset=>documents||preset.key!=='document');

export const eventTaskKeys:Record<string,string[]>={
  offline:['leaders','date','time','venue','notice'],
  online:['date','time','notice','registration'],
};
