import {api,remove} from './api';
export const activityTypes=[
 {value:'offline_activity',label:'线下活动'},
 {value:'online_activity',label:'线上活动'},
 {value:'milestone',label:'普通节点'},
];

export type EventTemplateSummary={id:string;name:string;event_type:string;task_count:number};
export type OrganizationTemplateSummary={id:string;name:string;version:number;events:EventTemplateSummary[];description?:string};
export type TemplateTask={id:string;title:string;template_key:string;category?:string;components?:{id?:string;type:string;label:string}[];offset_days?:number};
export type EventTemplate={id:string;name:string;event_type:string;tasks:TemplateTask[];agenda:string[]};
export type OrganizationTemplate=Omit<OrganizationTemplateSummary,'events'>&{events:EventTemplate[]};

export const templateEventForEditor=(event:EventTemplate,version:number)=>({
 ...event,canonical_name:event.name,version,time_spec:{},location_spec:{},
});
export const tasksInTemplateEvent=(event:EventTemplate)=>event.tasks.map(task=>({
 id:task.id,event_id:event.id,title:task.title,workspace:{template_key:task.template_key,category:task.category,state:'todo'},
}));

export async function exportTemplate(project:OrganizationTemplateSummary){
 const file=await api('admin/templates/'+project.id+'/export');
 const url=URL.createObjectURL(new Blob([JSON.stringify(file)],{type:'application/json'}));
 const link=document.createElement('a');
 link.href=url;
 link.download=project.name.replace(/[\\/:*?"<>|]/g,'-')+'.org-os.json';
 link.click();
 setTimeout(()=>URL.revokeObjectURL(url),1000);
}

export async function deleteTemplate(project:OrganizationTemplateSummary){
 if(!confirm('删除「'+project.name+'」？已创建的项目、活动和任务都会保留。删除后无法恢复。'))return false;
 await remove('admin/templates/'+project.id+'?version='+project.version);
 return true;
}
