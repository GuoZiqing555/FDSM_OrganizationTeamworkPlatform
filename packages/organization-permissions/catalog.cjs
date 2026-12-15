const tierLabels={admin:'系统管理员',full:'完全权限',standard:'正常权限',basic:'基础权限',restricted:'受限权限'};
const tierIds=Object.keys(tierLabels);
const memberAccess=['default','tier','departments','members','admins'];
const tierForRole={admin:'admin',teacher:'full',secretary:'full',manager:'standard',staff:'basic',leader:'restricted',guest:'restricted'};
const roleForTier={admin:'admin',full:'teacher',standard:'manager',basic:'staff',restricted:'guest'};

function normalizeTiers(list){
 if(!Array.isArray(list)||new Set(list).size!==list.length||list.some(id=>!tierIds.includes(id))||
   !list.includes('admin')||!list.includes('restricted'))throw new Error('权限档位必须保留系统管理员和受限权限');
 return tierIds.filter(id=>list.includes(id));
}
function tierOptions(active){return active.map((id,index)=>({id,name:tierLabels[id],rank:index+1}));}
function effectiveTier(id,active){
 const index=tierIds.indexOf(id);
 return index<0?'restricted':active.find(value=>tierIds.indexOf(value)>=index)||'restricted';
}
const permissionGroups=[
 {label:'组织资料',functions:[
  {id:'contacts_view',name:'查看他人联系方式',detail:'查看他人档案中的学号、微信和电话号码。',roles:['admin','teacher','secretary','leader'],modes:memberAccess},
  {id:'showcase_view',feature:'showcase',name:'查看组织宣传页',detail:'打开已发布的宣传页及展示图片。',roles:[],public:true,modes:[...memberAccess,'everyone']},
  {id:'showcase_manage',feature:'showcase',name:'管理组织宣传页',detail:'创建、编辑、发布、停止访问与删除宣传页。',roles:['admin'],modes:memberAccess},
 ]},
 {label:'项目与审批',functions:[
  {id:'project_delete',name:'将项目移入回收站',roles:['admin','teacher'],modes:memberAccess},
  {id:'proposal_review',feature:'ai',name:'审批他人的 AI 修改',detail:'查看并处理其他人提交的 AI 修改方案。',roles:['admin','teacher','secretary'],modes:memberAccess},
 ]},
 {label:'文件与在线文档',functions:[
  {id:'exam_view',name:'查看及下载试卷',detail:'查看或下载启用了试卷专项保护的文件。',ownerLabel:'试卷上传者',roles:['teacher','secretary','leader'],modes:memberAccess},
  {id:'asset_delete',name:'将文件移入回收站',ownerLabel:'文件上传者',roles:['admin','teacher','secretary'],modes:memberAccess},
  {id:'document_delete',feature:'documents',name:'删除及恢复在线文档',ownerLabel:'文档创建者',roles:['admin','teacher','secretary'],modes:memberAccess},
  {id:'asset_permissions',name:'设置文件权限',detail:'修改文件的查看、下载与编辑范围。',ownerLabel:'文件上传者',roles:['admin','teacher','secretary'],modes:memberAccess},
  {id:'document_permissions',feature:'documents',name:'设置在线文档权限',detail:'修改在线文档的查看和编辑范围。',ownerLabel:'文档创建者',roles:['admin','teacher','secretary'],modes:memberAccess},
  {id:'gallery_manage',feature:'images',name:'管理图片库收录',detail:'移出或恢复上传版本在图片库里的收录。',ownerLabel:'照片上传者',roles:['admin'],modes:memberAccess},
 ]},
];
const minimums={contacts_view:'full',showcase_view:'restricted',showcase_manage:'admin',project_delete:'full',
 proposal_review:'full',exam_view:'full',asset_delete:'full',document_delete:'full',asset_permissions:'full',document_permissions:'full',gallery_manage:'admin'};
for(const group of permissionGroups)for(const item of group.functions)item.minimum=minimums[item.id];
const permissions=new Map(permissionGroups.flatMap(group=>group.functions).map(item=>[item.id,item]));
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const positionId=/^position-\d+$/;
const validPermissionPositionId=id=>uuid.test(id)||positionId.test(id);
function normalizeAudience(value,hasOwner){
 if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('名单范围无效');
 const list=(key,valid)=>{
  const ids=value[key]??[];
  if(!Array.isArray(ids)||ids.length>200||ids.some(id=>typeof id!=='string'||!valid(id)))throw new Error('名单中的部门、职务或账号无效');
  return [...new Set(ids.map(id=>id.toLowerCase()))].sort();
 };
 if(hasOwner&&value.uploader!==undefined&&typeof value.uploader!=='boolean')throw new Error('名单中的上传者或创建者设置无效');
 return {department_ids:list('department_ids',id=>uuid.test(id)),position_ids:list('position_ids',validPermissionPositionId),
  account_ids:list('account_ids',id=>uuid.test(id)),...(hasOwner?{uploader:value.uploader??true}:{})};
}

function normalizePermissions(value,definitions=permissions){
 if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('权限配置无效');
 const rules={};
 for(const [key,rule] of Object.entries(value)){
  const item=definitions.get(key);
  if(!item||!rule||!item.modes.includes(rule.mode))throw new Error('权限功能或访问范围无效');
  if(rule.mode==='default')continue;
  if(rule.mode==='departments'){
   const ids=rule.department_ids;
   if(!Array.isArray(ids)||ids.length===0||ids.length>200||ids.some(id=>typeof id!=='string'||!uuid.test(id)))
    throw new Error(`请为「${item.name}」选择有效部门`);
   rules[key]={mode:rule.mode,department_ids:[...new Set(ids.map(id=>id.toLowerCase()))].sort()};
  }else if(rule.mode==='tier'){
   if(!tierIds.includes(rule.minimum))throw new Error(`请为「${item.name}」选择有效权限档位`);
   rules[key]={mode:'tier',minimum:rule.minimum,
    ...(rule.allow!==undefined?{allow:normalizeAudience(rule.allow,!!item.ownerLabel)}:{}),
    ...(rule.deny!==undefined?{deny:normalizeAudience(rule.deny,false)}:{})};
  }else rules[key]={mode:rule.mode};
 }
 return rules;
}

module.exports={permissionGroups,permissions,normalizePermissions,tierIds,tierLabels,tierForRole,roleForTier,normalizeTiers,tierOptions,effectiveTier,validPermissionPositionId};
