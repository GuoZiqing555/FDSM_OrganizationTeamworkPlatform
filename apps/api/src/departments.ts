import {semesterRank,type Semester} from '../../../packages/organization-assembly/semesters.cjs';
import { db, SqlClient } from './db';
import {BadRequestException,ConflictException,NotFoundException} from '@nestjs/common';
import {randomUUID} from 'node:crypto';
import {Actor,requireRole} from './security';
import {termDepartments,structureSettings,saveStructureSettings} from './semester-structure';

export async function departmentNames(client:SqlClient=db,includeDeleted=false) {
  return termDepartments(undefined,client,includeDeleted);
}

// Only explicitly linked units participate, using the project's own semester.
export function linkedDepartment(project:{owner_org_unit?:string;related_departments?:string[]},name:string,allProjects=false){
 return allProjects||project.owner_org_unit===name||!!project.related_departments?.includes(name);
}
export async function projectMemberships(terms:Semester[]){
 const groups=new Map(terms.map(term=>[semesterRank(term),term]));
 const global=new Map(await Promise.all([...groups].map(async ([rank,term])=>[
  rank,new Set((await termDepartments(term)).filter(row=>row.all_projects).map(row=>row.name))
 ] as const)));
 return (project:Semester&{owner_org_unit?:string;related_departments?:string[]},name:string)=>
  linkedDepartment(project,name,global.get(semesterRank(project))?.has(name));
}
export async function adminDepartments(actor:Actor){requireRole(actor,'admin');return departmentNames(db,true);}
function departmentFields(body:any,before?:any){
 const name=String(body.name??before?.name??'').trim();
 if(!name||name.length>40)throw new BadRequestException('部门名称应为 1 至 40 字');
 if(body.all_projects!==undefined&&typeof body.all_projects!=='boolean')throw new BadRequestException('关联所有项目设置无效');
 return {name,all_projects:body.all_projects??before?.all_projects??false};
}
export async function createDepartment(actor:Actor,body:any){
 const data=await structureSettings(actor,{}),value=departmentFields(body);
 const id=randomUUID();
 const position_ids:string[]=[];
 const next=await saveStructureSettings(actor,{...data,departments:[...data.departments,{id,...value,position_ids,version:0}]});
 return next.departments.find(row=>row.id===id);
}
export async function updateDepartment(actor:Actor,id:string,body:any){
 const data=await structureSettings(actor,{}),before=data.departments.find(row=>row.id===id);
 if(!before)throw new NotFoundException('部门不存在');
 if(body.expected_version!==before.version)throw new ConflictException('部门已更新，请刷新后重试');
 const value=departmentFields(body,before);
 const next=await saveStructureSettings(actor,{...data,departments:data.departments.map(row=>row.id===id?
  {...row,...value,deleted_at:body.deleted===false?null:body.deleted===true?new Date().toISOString():row.deleted_at}:row)});
 return next.departments.find(row=>row.id===id);
}
export async function deleteDepartment(actor:Actor,id:string,version:number){
 await updateDepartment(actor,id,{expected_version:version,deleted:true});
 return {id};
}
