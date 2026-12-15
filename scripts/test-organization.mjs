// Explicit school-shaped data for isolated tests only. Production starts empty.
export const identityRole={指导老师:'teacher',秘书长:'secretary',副秘书长:'secretary',部长:'manager',副部长:'manager',部长助理:'staff',干事:'staff',系统管理员:'admin',领导:'leader',观察员:'guest'};
export const fixtureAccount=(role,org_unit='培训部')=>({
 identity:Object.keys(identityRole).find(name=>identityRole[name]===role),
 org_unit:['guest','admin'].includes(role)?null:org_unit,
});
export const IDENTITIES=Object.keys(identityRole);
const positions=IDENTITIES.map((name,i)=>({id:'position-'+i,name,role:identityRole[name]}));
const departments=['综合办公室','培训部','实践部','宣传部','组织部','秘书团&指导老师','领导'].map((name,i)=>({
 id:'10000000-0000-4000-8000-00000000000'+(i+1),name,projects:[],version:0,
 all_projects:name==='秘书团&指导老师',position_ids:positions.filter(p=>p.name!=='观察员').map(p=>p.id),
}));
export const fixture={configured:true,positions,departments};
export async function installTestOrganization(client){
 await client.query("INSERT INTO semester_structures(semester_year,semester_season,structure) VALUES(1900,'spring',$1)",[JSON.stringify(fixture)]);
}
export async function configureTestOrganization(request,term){
 const route='admin/semester-structure';
 const before=await request(route+(term?'?'+new URLSearchParams(term):''));
 return request(route,{method:'PATCH',body:{...before,...fixture}});
}
