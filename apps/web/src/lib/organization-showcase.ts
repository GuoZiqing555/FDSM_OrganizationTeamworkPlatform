export type ShowcaseChoice={event_id:string;id:string};
export type ShowcaseMaterial=ShowcaseChoice&{
 title:string;kind:'photo'|'presentation'|'news'|'document';
 image_url?:string;body?:string;
};
export type ShowcaseDepartment={id:string;name:string;intro?:string};
export type ShowcaseEvent={id:string;name:string;project_name:string;department:string|null;date:string|null;location:string|null;intro?:string};
export type ShowcaseDraft={
 title:string;description:string;department_ids:string[];event_ids:string[];
 department_intros:Record<string,string>;event_intros:Record<string,string>;
};
export type ShowcaseContent=Pick<ShowcaseDraft,'title'|'description'>&{
 brand:{name:string;logo_url:string|null};departments:ShowcaseDepartment[];events:ShowcaseEvent[];materials:ShowcaseMaterial[];cover:ShowcaseChoice|null;requires_sign_in?:boolean;
};
export type ShowcasePublication={path:string;at:string};
export type ShowcaseSummary={
 id:string;title:string;description:string;departments:number;activities:number;revision:number;updated_at:string;published:ShowcasePublication|null;stopped:boolean;
};
export type ShowcaseEditorState=Pick<ShowcaseContent,'brand'|'departments'>&{
 id:string|null;draft:ShowcaseDraft;revision:number;published:ShowcasePublication|null;preview_update_needed:boolean;events:(ShowcaseEvent&{has_material:boolean})[];
};
export const showcasePage='/organization/showcase';
export const showcaseAPI='organization/showcase';
export const showcaseMaterialsUpdated='organization-materials-updated';
export const showcaseKey=(item:ShowcaseChoice)=>item.event_id+':'+item.id;
export const materialLabels={photo:'照片',presentation:'演示文稿',news:'通讯稿',document:'资料'};
