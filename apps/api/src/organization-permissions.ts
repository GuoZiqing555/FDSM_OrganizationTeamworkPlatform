import {BadRequestException,ConflictException,ForbiddenException} from '@nestjs/common';
import type {PermissionAudience,PermissionDefinition,PermissionId,PermissionRule} from '../../../packages/organization-permissions/types';
import {db,many,one,type SqlClient} from './db';
import {organizationSettings} from './deployed-organization';
import {currentSemester} from './semesters';
import {audit,requireRole,type Actor} from './security';
import {featureSettings} from './feature-settings';
import {semesterStructure,resolveAppointment} from './semester-structure';
import {activePermissionTiers,permissionTierOptions,meetsPermissionTier} from './permission-tiers';

type Rules=Partial<Record<PermissionId,PermissionRule>>;
const {permissions,permissionGroups,normalizePermissions}=require('../../../packages/organization-permissions/catalog.cjs') as {
 permissions:Map<PermissionId,PermissionDefinition>;permissionGroups:Group[];
 normalizePermissions:(input:unknown,definitions?:Map<PermissionId,PermissionDefinition>)=>Rules;
};
type Group={label:string;functions:PermissionDefinition[]};
async function visiblePermissionGroups(tx:SqlClient=db):Promise<Group[]>{
 const flags=featureSettings();
 const builtins=permissionGroups.map(group=>({...group,functions:group.functions.filter(item=>!item.feature||flags[item.feature])}));
 return builtins.filter(group=>group.functions.length);
}

type Appointment={department_id:string;department:string;position_id?:string;position:string};
type PermissionContext={ownerId?:string|null};

async function readRules(tx:SqlClient=db){
 const stored=await one<{rules:Rules;revision:number}>('SELECT rules,revision FROM organization_permission_config WHERE id=1',[],tx);
 return stored??{rules:organizationSettings()?.permissions??{},revision:0};
}

export async function organizationPermissionRule(id:PermissionId,tx:SqlClient=db):Promise<PermissionRule>{
 return (await readRules(tx)).rules[id]??{mode:'default'};
}

export async function activePermissionAppointments(actor:Actor,tx:SqlClient){
 const term=currentSemester();
 const structure=await semesterStructure(term,tx);
 const rows=await many<{department:string;position:string}>(`
  SELECT DISTINCT t.name AS department,a.position FROM person_appointments a
  JOIN persons p ON p.id=a.person_id JOIN department_terms t ON t.id=a.department_term_id
  WHERE p.account_id=$1 AND p.deleted_at IS NULL AND p.status='active'
   AND t.semester_year=$2 AND t.semester_season=$3`,[actor.id,term.semester_year,term.semester_season],tx);
 return rows.flatMap(row=>{
  const match=resolveAppointment(structure,row);
  return match?[{...row,department_id:match.department.id,position_id:match.position.id}]:[];
 });
}

export async function permissionPeople(tx:SqlClient=db){
 const people=await many<{id:string;username:string;display_name:string;org_unit:string|null}>(
  'SELECT id,username,display_name,org_unit FROM accounts WHERE deleted_at IS NULL ORDER BY display_name,id',[],tx);
 return people.map(p=>({id:p.id,name:p.display_name,username:p.username,department:p.org_unit}));
}

export async function permissionSettings(actor:Actor){
 requireRole(actor,'admin');
 const term=currentSemester();
 const [{rules,revision},structure,people,groups]=await Promise.all([readRules(),semesterStructure(term),permissionPeople(),visiblePermissionGroups()]);
 const departments=structure.departments.filter(row=>!row.deleted_at).map(({id,name})=>({id,name}));
 const positions=structure.positions.map(({id,name})=>({id,name}));
 return {term,tiers:permissionTierOptions(),rules,revision,groups,options:{departments,positions,people}};
}

export async function savePermissionSettings(actor:Actor,body:any){
 requireRole(actor,'admin');
 return db.transaction(async tx=>{
  await tx.query('LOCK TABLE semester_structures,organization_permission_config IN SHARE ROW EXCLUSIVE MODE');
  const previous=await readRules(tx),term=currentSemester();
  if((body.changes===undefined&&previous.revision!==body.revision)||body.semester_year!==term.semester_year||body.semester_season!==term.semester_season)
   throw new ConflictException('权限或当前学期已变化，请刷新后重试');
  const active=activePermissionTiers();
  let changes:Rules;
  try{changes=normalizePermissions(body.changes??body.rules,permissions);}
  catch(error){throw new BadRequestException((error as Error).message);}
  for(const [key,rule] of Object.entries(changes)){
   if(!rule)continue;
   const existing=previous.rules[key as PermissionId];
   if(rule.mode==='tier'){
    if(!active.includes(rule.minimum!)&&(existing?.mode!=='tier'||existing.minimum!==rule.minimum))
     throw new BadRequestException('该权限档位已关闭，请刷新后重试');
   }else if(existing?.mode!==rule.mode||JSON.stringify([...(existing.department_ids??[])].sort())!==JSON.stringify(rule.department_ids??[])){
    throw new BadRequestException('请使用权限档位配置访问范围');
   }
  }
  const rules={...previous.rules,...changes};
  const revision=previous.revision+1;
  await tx.query(`INSERT INTO organization_permission_config(id,rules,revision) VALUES(1,$1,$2)
    ON CONFLICT(id) DO UPDATE SET rules=EXCLUDED.rules,revision=EXCLUDED.revision`,[JSON.stringify(rules),revision]);
  await audit(tx,actor,'update','organization_permission',actor.id,previous.rules,rules);
  return {term,tiers:permissionTierOptions(),rules,revision};
 });
}

function needsAppointments(rule:PermissionRule,actor:Actor){
 return !actor.anonymous&&(rule.mode==='departments'||
  rule.mode==='tier'&&[rule.allow,rule.deny].some(list=>list?.department_ids.length||list?.position_ids.length));
}

function matches(list:PermissionAudience|undefined,actor:Actor,appointments:Appointment[]){
 return !!list&&(list.account_ids.includes(actor.id)||appointments.some(row=>
  list.department_ids.includes(row.department_id)||!!row.position_id&&list.position_ids.includes(row.position_id)));
}

function allowed(definition:PermissionDefinition,rule:PermissionRule,actor:Actor,appointments:Appointment[],context:PermissionContext){
 if(rule.mode==='everyone'||rule.mode==='default'&&definition.public)return true;
 if(actor.anonymous)return false;
 if(matches(rule.deny,actor,appointments))return false;
 if(definition.ownerLabel&&rule.allow?.uploader!==false&&context.ownerId===actor.id)return true;
 if(matches(rule.allow,actor,appointments))return true;
 switch(rule.mode){
  case 'tier':return meetsPermissionTier(actor,rule.minimum!);
  case 'members':return true;
  case 'admins':return actor.role==='admin';
  case 'departments':return appointments.some(row=>rule.department_ids?.includes(row.department_id));
  case 'default':return definition.roles.includes(actor.role);
  default:return false;
 }
}

export async function organizationPermissionCheck(actor:Actor,id:PermissionId,tx:SqlClient=db,rule?:PermissionRule){
 const definition=permissions.get(id);
 if(!definition)return ()=>false;
 const current=rule??await organizationPermissionRule(id,tx);
 const appointments=needsAppointments(current,actor)?await activePermissionAppointments(actor,tx):[];
 return (context:PermissionContext={})=>allowed(definition,current,actor,appointments,context);
}

export async function canAccessOrganizationPermission(actor:Actor,id:PermissionId,tx:SqlClient=db,context?:PermissionContext){
 return (await organizationPermissionCheck(actor,id,tx))(context);
}

export async function requireOrganizationPermission(actor:Actor,id:PermissionId,tx:SqlClient=db,context?:PermissionContext){
 if(!await canAccessOrganizationPermission(actor,id,tx,context))throw new ForbiddenException(`没有「${permissions.get(id)?.name??'此功能'}」权限`);
}

async function permissionResults(actor:Actor,definitions:PermissionDefinition[]){
 if(!definitions.length)return {} as Record<PermissionId,boolean>;
 const {rules}=await readRules();
 const entries=definitions.map(definition=>[definition,rules[definition.id]??{mode:'default'}] as const);
 const appointments=entries.some(([,rule])=>needsAppointments(rule,actor))?await activePermissionAppointments(actor,db):[];
 return Object.fromEntries(entries.map(([definition,rule])=>[definition.id,allowed(definition,rule,actor,appointments,{})])) as Record<PermissionId,boolean>;
}

export async function organizationPermissionsFor(actor:Actor){
 return permissionResults(actor,[...permissions.values()]);
}
