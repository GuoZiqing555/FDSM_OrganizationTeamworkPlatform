export type ChangeGroup={key:string;name:string;type:string;items:any[]};
export type EventGroup={key:string;name:string;groups:ChangeGroup[]};
export type ProjectGroup={key:string;name:string;semester?:string;groups:ChangeGroup[];events:EventGroup[]};
export function groupProposal(items:any[]):ProjectGroup[]{
 const projects:ProjectGroup[]=[];
 for(const item of items){
  const hierarchy=item.payload?.preview?.hierarchy;
  const {project,event}=hierarchy||{};
  const target=hierarchy?.target??{key:item.id,type:item.kind.split('.')[0],name:item.label};
  const projectKey=project?.key||'other';let parent=projects.find(x=>x.key===projectKey);
  if(!parent){parent={key:projectKey,name:project?.name||'其它资料',semester:project?.semester,groups:[],events:[]};projects.push(parent);}
  if(project){parent.name=project.name;parent.semester=project.semester||parent.semester;}
  let groups=parent.groups;
  if(event){let e=parent.events.find(x=>x.key===event.key);if(!e){e={key:event.key,name:event.name,groups:[]};parent.events.push(e);}e.name=event.name;groups=e.groups;}
  let group=groups.find(g=>g.key===target.key);if(!group){group={key:target.key,name:target.name,type:target.type,items:[]};groups.push(group);}group.name=target.name;group.items.push(item);
 }
 return projects;
}
export type DraftField={field:string;value:any;item_id:string};
export type DiffRow={label:string;before:string;after:string;status?:string;value_type?:string;before_value?:any;after_value?:any;isNew?:boolean;edit?:DraftField};
export function mergedRows(items:any[],rows:(item:any)=>DiffRow[]):DiffRow[]{
 const result:DiffRow[]=[];
 for(const item of items){const status=`${item.review_status}:${item.execution_status}`;
  for(const row of rows(item)){
   const last=result.findLast(r=>r.label===row.label);
   // Only collapse consecutive changes that will have the same review outcome.
   if(last&&last.status===status&&last.after===row.before){last.after=row.after;last.after_value=row.after_value;last.value_type=row.value_type||last.value_type;last.edit=row.edit;}
   else result.push({...row,status,isNew:row.before==='未创建'});
  }
 }
 return result;
}
