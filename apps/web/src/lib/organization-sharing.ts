import {post} from './api';
import type {ActivityCard} from './use-workspace-activities';

export type ShareGrant={
 id:string;host:string;guest:string;project_name:string;host_name:string;guest_name?:string;event_id:string|null;event_name:string|null;
 access:'view'|'edit';status:'pending'|'accepted'|'expired'|'revoked';expires:number|null;members:string[];link_kind?:'organization'|'public'|null;
};
export type SharedTarget={id:string;version:number};
export type SharedEvent=SharedTarget&{canonical_name:string|null;event_type:string;time_spec:ActivityCard['time_spec']&{end_date?:{value?:string;certainty?:string}};location?:string|null;
 name_tentative?:boolean;status?:string;location_spec?:{value?:string|null;certainty?:string};agenda?:{id:string;title:string;start_time_of_day?:string|null;notes?:string|null}[]};
type SharedProjectInfo=SharedTarget&{name:string;status:string;semester_year:number;semester_season:'spring'|'autumn';is_ended:boolean;owner_org_unit?:string|null};
export type SharedNote={id:string;label:string;text:string|null};
export type SharedTask=SharedTarget&{event_id:string|null;title:string;state:string|null;deadline:string|null;notes:SharedNote[];
 description?:string;workflow_state?:string;deadline_spec?:any;workspace?:{state?:string;template_key?:string;category?:string;components?:any[]}};
export type SharedProject={
 single_date?:boolean;
 workspace_view?:boolean;editable?:boolean;show_text?:boolean;full_access?:boolean;
 display?:{event_people?:boolean;event_materials?:boolean;component_status?:boolean;component_assignees?:boolean;review?:boolean;documents?:boolean;task_card_mode?:'simple'|'full'};
 project:SharedProjectInfo;
 events:SharedEvent[];
 tasks:SharedTask[];
 templates:{key:string;name:string;category:string;group?:string}[];
 grant?:ShareGrant;
 host_name?:string;
 host_origin?:string;
 scope?:'event'|'project';
};
export type SharedWorkbench={items:{grant:string;host_name:string;project:SharedProjectInfo;events:SharedEvent[]}[];unavailable:boolean};
export const shareRequest=<T,>(body:unknown,signal?:AbortSignal)=>post<T>('organization/sharing',body,undefined,signal);

export function sharedWorkspaceHref(grant:string,options:{event?:string|null;task?:string;view?:'timeline'|'summary';document?:string}={}){
 const query=new URLSearchParams({grant});
 if(options.event)query.set('event',options.event);
 if(options.task)query.set('task',options.task);
 if(options.view)query.set('view',options.view);
 if(options.document)query.set('document',options.document);
 return '/sharing?'+query;
}
