import {BadRequestException,ConflictException} from '@nestjs/common';
import {createHash,randomUUID} from 'node:crypto';
import {db,many,one,type SqlClient} from './db';
import {audit,requireRole,type Actor,type Role} from './security';
import {currentSemester,semesterFields,semesterRank} from './semesters';
import type {PermissionTier} from '../../../packages/organization-permissions/types';
import {activePermissionTiers,permissionTierOptions,tierContract} from './permission-tiers';

type Term=Pick<ReturnType<typeof semesterFields>,'semester_year'|'semester_season'>;
type Position={id:string;name:string;role:Role;tier?:PermissionTier};
const positionTier=(position:Position)=>position.tier??tierContract.tierForRole[position.role];
type Department={id:string;name:string;all_projects:boolean;position_ids:string[];deleted_at?:string|null;version:number};
type Structure={departments:Department[];positions:Position[];configured:boolean};
const protectedPositions:Position[]=[
 {id:'position-7',name:'系统管理员',role:'admin'},
 {id:'position-9',name:'观察员',role:'guest'},
];
const rolePriority:Role[]=['admin','teacher','secretary','manager','staff','leader','guest'];
const termArgs=(term:Term)=>[term.semester_year,term.semester_season];
export function nextSemester(term:Term):Term{
 return term.semester_season==='spring'?{semester_year:term.semester_year,semester_season:'autumn'}:
  {semester_year:term.semester_year+1,semester_season:'spring'};
}

const rankSql=(prefix='')=>`${prefix}semester_year*2+CASE WHEN ${prefix}semester_season='autumn' THEN 1 ELSE 0 END`;

// A saved structure applies until the next explicit configuration. Roster entries
// alone do not start a new configuration. Historical changes cover one term only.
async function structureRange(term:Term,tx:SqlClient):Promise<[number,number|null]>{
 const start=semesterRank(term);
 if(start<semesterRank(currentSemester())){
  const successor=nextSemester(term);
  await storeStructure(successor,await semesterStructure(successor,tx),tx,true);
  return [start,start+1];
 }
 const next=await one<{boundary:number|null}>(`SELECT min(${rankSql()}) AS boundary
  FROM semester_structures WHERE ${rankSql()}>$1`,[start],tx);
 return [start,next?.boundary??null];
}
const inRange=(prefix='')=>`int4range($1,$2,'[)') @> (${rankSql(prefix)})`;

export async function semesterStructure(term:Term=currentSemester(),tx:SqlClient=db):Promise<Structure>{
 const exact=await one<{structure:Structure}>(`SELECT structure FROM semester_structures
  WHERE ${rankSql()}<=$1
  ORDER BY semester_year DESC,CASE WHEN semester_season='autumn' THEN 1 ELSE 0 END DESC LIMIT 1`,[semesterRank(term)],tx);
 return exact?.structure??{configured:false,departments:[],positions:protectedPositions.map(row=>({...row}))};
}

export function resolveAppointment(data:Structure,row:{department:string;position:string}){
 const department=data.departments.find(item=>!item.deleted_at&&item.name===row.department);
 const position=data.positions.find(item=>item.name===row.position);
 return department&&position&&department.position_ids.includes(position.id)?{department,position}:null;
}

export function selectPosition(data:Structure,name:unknown,department:string|null){
 const position=data.positions.find(item=>item.name===name);
 if(!position)throw new BadRequestException('请选择本学期已设置的职务');
 if(department&&!resolveAppointment(data,{department,position:position.name}))
  throw new BadRequestException('本学期部门未设置该职务，请在部门与职务管理中调整');
 if(!department&&!protectedPositions.some(item=>item.id===position.id))
  throw new BadRequestException('请为该职务选择已关联的部门');
 return position;
}

export async function termDepartments(term:Term=currentSemester(),tx:SqlClient=db,includeDeleted=false){
 const data=await semesterStructure(term,tx);
 return data.departments.filter(row=>includeDeleted||!row.deleted_at).map(row=>({...row,
  positions:row.position_ids.map(id=>data.positions.find(position=>position.id===id)?.name).filter((name):name is string=>!!name),
 }));
}

const revision=(structure:Structure)=>createHash('sha256').update(JSON.stringify(structure,(_key,value)=>
 value&&typeof value==='object'&&!Array.isArray(value)?Object.fromEntries(Object.keys(value).sort().map(key=>[key,value[key]])):value)).digest('hex');
function readTerm(body:any){
 const term=semesterFields({...body,semester_year:body.semester_year===undefined?undefined:Number(body.semester_year)});
 if(semesterRank(term)>semesterRank(nextSemester(currentSemester())))throw new BadRequestException('最远可以设置下一个学期');
 return term;
}
const displayStructure=(data:Structure)=>({...data,tiers:permissionTierOptions(),positions:data.positions.map(position=>({...position,tier:positionTier(position),
 protected:protectedPositions.some(row=>row.id===position.id),lockedTier:position.name==='系统管理员'}))});
export async function structureSettings(actor:Actor,query:any){
 requireRole(actor,'admin');
 const term=readTerm(query),data=await semesterStructure(term);
 return {...term,...displayStructure(data),revision:revision(data),current:currentSemester()};
}

function cleanName(input:unknown){
 if(typeof input!=='string'||!input.trim()||input.trim().length>40||/[\u0000-\u001f\u007f]/.test(input))throw new BadRequestException('名称须为 1 至 40 字');
 return input.trim();
}
const validId=(id:unknown):id is string=>typeof id==='string'&&/^(?:[a-f0-9-]{36}|position-\d+)$/i.test(id);

function validateStructure(body:any,before:Structure):Structure{
 if(!Array.isArray(body.positions)||!Array.isArray(body.departments)||body.positions.length>100||body.departments.length>200)
  throw new BadRequestException('请检查部门和职务设置');
 const active=activePermissionTiers();
 const positions:Position[]=body.positions.map((row:any)=>{
  const original=before.positions.find(item=>item.id===row?.id);
  if(!validId(row?.id))throw new BadRequestException('职务标识无效');
  if(row.tier===undefined){
   if(!rolePriority.includes(row.role)||row.role==='admin'&&original?.role!=='admin')throw new BadRequestException('职务或权限级别无效');
   return {id:row.id,name:cleanName(row.name),role:row.role,...(original?.tier&&row.role===original.role?{tier:original.tier}:{})};
  }
  const tier=row.tier as PermissionTier;
  if(!active.includes(tier)&&(!original||tier!==positionTier(original)))throw new BadRequestException('该权限档位已关闭，请重新选择');
  const role=original&&positionTier(original)===tier?original.role:tierContract.roleForTier[tier];
  return {id:row.id,name:cleanName(row.name),role,tier};
 });
 if(new Set(positions.map(row=>row.id)).size!==positions.length||new Set(positions.map(row=>row.name)).size!==positions.length)
  throw new BadRequestException('职务名称不能重复');
 for(const fixed of protectedPositions){
  const position=positions.find(row=>row.id===fixed.id);
  if(position?.name!==fixed.name)throw new BadRequestException(fixed.name+'职务不可删除或改名');
  if(fixed.role==='admin'&&(position.role!=='admin'||positionTier(position)!=='admin'))
   throw new BadRequestException('系统管理员的权限不可更改');
 }
 const positionIds=new Set(positions.map(row=>row.id));
 const departments:Department[]=body.departments.map((row:any)=>{
  if(!validId(row?.id)||!Array.isArray(row.position_ids)||row.position_ids.some((id:unknown)=>!positionIds.has(String(id)))||
    typeof row.all_projects!=='boolean')throw new BadRequestException('请检查部门和职务设置');
  const previous=before.departments.find(item=>item.id===row.id);
  return {id:row.id,name:cleanName(row.name),position_ids:[...new Set<string>(row.position_ids)],
   all_projects:row.all_projects,version:(previous?.version??0)+1,deleted_at:row.deleted_at?previous?.deleted_at??new Date().toISOString():null};
 });
 if(new Set(departments.map(row=>row.id)).size!==departments.length||new Set(departments.map(row=>row.name)).size!==departments.length)
  throw new BadRequestException('部门名称不能重复');
 if(before.departments.some(row=>!row.deleted_at&&!departments.some(next=>next.id===row.id)))
  throw new BadRequestException('请先撤销部门，再永久删除');
 return {configured:true,departments,positions};
}

async function storeStructure(term:Term,structure:Structure,tx:SqlClient,onlyMissing=false){
 await tx.query(`INSERT INTO semester_structures(semester_year,semester_season,structure) VALUES($1,$2,$3)
  ON CONFLICT(semester_year,semester_season) DO ${onlyMissing?'NOTHING':'UPDATE SET structure=EXCLUDED.structure'}`,[...termArgs(term),JSON.stringify(structure)]);
}

async function validatedRange(term:Term,before:Structure,next:Structure,tx:SqlClient){
 const range=await structureRange(term,tx);
 const records=await many<Term&{department:string;position:string}>(`SELECT DISTINCT d.semester_year,d.semester_season,d.name AS department,a.position
  FROM department_terms d JOIN person_appointments a ON a.department_term_id=d.id JOIN persons p ON p.id=a.person_id
  LEFT JOIN accounts ac ON ac.id=p.account_id WHERE ${inRange('d.')} AND p.deleted_at IS NULL AND p.status='active'
  AND (p.account_id IS NULL OR ac.deleted_at IS NULL)`,range,tx);
 // Process the selected term first and stop at the first incompatible future roster.
 records.sort((a,b)=>semesterRank(a)-semesterRank(b));
 for(const row of records){
  const previous=before.departments.find(dept=>dept.name===row.department);
  if(!previous)continue; // Only changes to this term's known departments can invalidate an appointment.
  const department=next.departments.find(dept=>dept.id===previous.id);
  const position=before.positions.find(value=>value.name===row.position);
  if(department&&!department.deleted_at&&position&&department.position_ids.includes(position.id))continue;
  if(semesterRank(row)===range[0])
   throw new ConflictException(`「${row.department} · ${row.position}」仍有人员在职，请先在学期任职表里删除相关的任职信息`);
  // Keep the scheduled department and position effective without cancelling the current edit.
  await storeStructure(row,before,tx,true);
  return [range[0],semesterRank(row)];
 }
 return range;
}

export async function saveStructureSettings(actor:Actor,body:any){
 requireRole(actor,'admin');
 const term=readTerm(body);
 return db.transaction(async tx=>{
  await tx.query('LOCK TABLE semester_structures,accounts,persons,department_terms,person_appointments IN SHARE ROW EXCLUSIVE MODE');
  const before=await semesterStructure(term,tx);
  if(revision(before)!==body.revision)throw new ConflictException('组织架构已更新，请刷新后重试');
  const next=validateStructure(body,before);
  const range=await validatedRange(term,before,next,tx);
  const renamedDepartments=before.departments.flatMap(previous=>{
   const row=next.departments.find(item=>item.id===previous.id);
   return row&&row.name!==previous.name?[{previous:previous.name,name:row.name,temporary:randomUUID()}]:[];
  });
  const renamedPositions=before.positions.flatMap(previous=>{
   const row=next.positions.find(item=>item.id===previous.id);
   return row&&row.name!==previous.name?[{previous:previous.name,name:row.name,temporary:randomUUID()}]:[];
  });
  for(const property of ['temporary','name'] as const){
   for(const row of renamedDepartments){
    const old=property==='temporary'?row.previous:row.temporary;
    await tx.query(`UPDATE department_terms SET name=$4 WHERE ${inRange()} AND name=$3`,[...range,old,row[property]]);
    await tx.query(`UPDATE projects SET owner_org_unit=CASE WHEN owner_org_unit=$3 THEN $4 ELSE owner_org_unit END,
     related_departments=(SELECT COALESCE(jsonb_agg(CASE WHEN d=$3 THEN $4 ELSE d END),'[]'::jsonb) FROM jsonb_array_elements_text(related_departments) d),
     updated_at=now(),version=version+1 WHERE ${inRange()}
     AND (owner_org_unit=$3 OR related_departments @> jsonb_build_array($3::text))`,[...range,old,row[property]]);
   }
   for(const row of renamedPositions)await tx.query(`UPDATE person_appointments a SET position=$4 FROM department_terms d
    WHERE d.id=a.department_term_id AND ${inRange('d.')} AND a.position=$3`,
    [...range,property==='temporary'?row.previous:row.temporary,row[property]]);
  }
  await storeStructure(term,next,tx);
  await audit(tx,actor,'update','semester_structure',actor.id,before,{...term,...next});
  return {...term,...displayStructure(next),revision:revision(next),current:currentSemester()};
 });
}

export async function effectiveAccount<T extends Actor>(actor:T,tx:SqlClient=db,structure?:Structure):Promise<T>{
 // System administrators retain access to maintain the next roster and recover an empty term.
 if(actor.role==='admin')return {...actor,identity:'系统管理员',permission_tier:'admin'};
 const term=currentSemester(),data=structure??await semesterStructure(term,tx);
 const rows=await many<{department:string;position:string}>(`SELECT d.name AS department,a.position FROM person_appointments a
  JOIN persons p ON p.id=a.person_id JOIN department_terms d ON d.id=a.department_term_id
  WHERE p.account_id=$1 AND p.deleted_at IS NULL AND p.status='active' AND d.semester_year=$2 AND d.semester_season=$3
  ORDER BY d.name,a.position`,[actor.id,...termArgs(term)],tx);
 return {...actor,...termIdentity(rows,data)};
}

export function termIdentity(rows:{department:string;position:string}[],data:Structure){
 const active=activePermissionTiers(),rank=(position:Position)=>active.indexOf(tierContract.effectiveTier(positionTier(position),active));
 const matches=rows.flatMap(row=>{
  const match=resolveAppointment(data,row);
  return match?[match]:[];
 }).sort((a,b)=>rank(a.position)-rank(b.position)||rolePriority.indexOf(a.position.role)-rolePriority.indexOf(b.position.role)||
  data.positions.indexOf(a.position)-data.positions.indexOf(b.position));
 const primary=matches[0];
 const assigned=primary?positionTier(primary.position):'restricted';
 const permission_tier=tierContract.effectiveTier(assigned,active);
 const role=primary&&assigned===permission_tier?primary.position.role:tierContract.roleForTier[permission_tier];
 return {identity:primary?.position.name??'观察员',role,permission_tier,org_unit:primary?.department.name??null};
}
