import {BadRequestException,ConflictException} from '@nestjs/common';
import {createHash,randomUUID} from 'node:crypto';
import bcrypt from 'bcryptjs';
import {db,many,one,SqlClient} from './db';
import {Actor,audit,requireRole} from './security';
import {appointmentRows,sameTerm} from './directory';
import {semesterStructure,termDepartments,termIdentity} from './semester-structure';
import {currentSemester,semesterFields} from './semesters';

async function snapshot(tx:SqlClient,term:ReturnType<typeof semesterFields>){
 const structure=await semesterStructure(term,tx),departments=await termDepartments(term,tx,true);
 const people=await many<any>(`SELECT p.id,p.account_id,p.display_name,p.version,p.identity,a.username,a.role FROM persons p LEFT JOIN accounts a ON a.id=p.account_id
 WHERE p.deleted_at IS NULL AND p.status='active' AND (p.account_id IS NULL OR (a.id IS NOT NULL AND a.deleted_at IS NULL)) ORDER BY p.id`,[],tx);
 const appointments=await appointmentRows(tx);
 // Include reserved (also deleted) login names without exposing account secrets.
 const usernames=await many<any>('SELECT username FROM accounts ORDER BY username',[],tx);
 const revision=createHash('sha256').update(JSON.stringify({structure,departments,people,appointments,usernames})).digest('hex');
 return {structure,departments,people,appointments,usernames,revision};
}
export async function semesterRoster(actor:Actor,query:any){
 requireRole(actor,'admin');const term=semesterFields(query),data=await snapshot(db,term);
 const people=new Map(data.people.map(p=>[p.id,p]));
 const entries=data.appointments.filter(a=>sameTerm(a,term)&&people.has(a.person_id)).map(a=>({key:a.id,department:a.department,position:a.position,name:people.get(a.person_id).display_name,person_id:a.person_id,username:people.get(a.person_id).username}));
 return {semester_year:term.semester_year,semester_season:term.semester_season,revision:data.revision,departments:data.departments.filter(d=>!d.deleted_at||entries.some(a=>a.department===d.name)),entries};
}
async function plan(body:any,tx:SqlClient){
 const term=semesterFields(body),data=await snapshot(tx,term);
 if(body.revision!==data.revision)throw new ConflictException('人员或任职记录已变化，请重新加载任职表后核对');
 if(!Array.isArray(body.entries)||body.entries.length>2000)throw new BadRequestException('任职表最多支持 2000 条记录');
 const keys=new Set<string>();
 const items:any[]=body.entries.map((entry:any)=>{
   if(!entry||typeof entry.key!=='string'||!entry.key||keys.has(entry.key))throw new BadRequestException('任职条目标识无效');keys.add(entry.key);
   const name=typeof entry.name==='string'?entry.name.trim():'';
   if(!name||name.length>100||/[\u0000-\u001f]/.test(name)||typeof entry.position!=='string')throw new BadRequestException('请填写姓名和有效职位');
   const department=data.departments.find(d=>d.name===entry.department);
   if(!department)throw new BadRequestException('部门不存在，请刷新部门列表');
   if(!data.structure.positions.some(row=>row.name===entry.position)||!department.positions.includes(entry.position))
    throw new BadRequestException('这个学期的部门未设置该职务，请刷新任职表');
   const candidates=data.people.filter(p=>p.display_name===name).map(p=>({...p,appointments:data.appointments.filter(a=>a.person_id===p.id)}));
   const existing=entry.person_id|| (entry.choice!=='new'?entry.choice:undefined);
   let person=existing?candidates.find(p=>p.id===existing):undefined;
   if(existing&&!person)throw new BadRequestException('选中的人员与姓名不匹配，请重新选择');
   const reason=!existing&&entry.choice!=='new'&&candidates.length>1?'同名人员，请选择具体账号':'';
   if(!person&&!reason&&entry.choice!=='new'&&candidates.length===1)person=candidates[0];
   const create=!reason&&!person;
   const needsAccount=create||!!person&&!person.account_id;
   const username=needsAccount?(typeof entry.username==='string'?entry.username.trim():name):person?.username;
   let issue=reason;
   if(needsAccount&&(!username||[...username].length>80||/[\u0000-\u001f\u007f]/.test(username)))issue='请填写 1 至 80 字的登录用户名';
   if(needsAccount&&data.usernames.some(u=>u.username===username))issue='登录用户名已占用，请另设用户名；真实姓名保持不变';
   if(department.deleted_at&&(!person||!data.appointments.some(a=>sameTerm(a,term)&&a.person_id===person.id&&a.department===entry.department&&a.position===entry.position)))throw new BadRequestException('已删除部门只能保留原有任职');
   return {...entry,name,person_id:person?.id,username,create,needsAccount,issue,candidates,person};
 });
 const seen=new Set<string>(),newUsers=new Map<string,string>(),profileLogins=new Map<string,string>();
 for(const item of items){
   if(item.issue)continue;
   const target=item.person_id||`new:${item.username}`;
   const key=JSON.stringify([target,item.department,item.position]);
   if(seen.has(key))item.issue='同一人员在同一部门的相同职位重复填写';seen.add(key);
   if(item.needsAccount){const who=item.person_id||`new:${item.name}`;const previous=newUsers.get(item.username);if(previous&&previous!==who)item.issue='不同人员不能使用相同登录用户名';newUsers.set(item.username,who);}
   if(item.needsAccount&&item.person_id){const previous=profileLogins.get(item.person_id);if(previous&&previous!==item.username)item.issue='同一档案的多个职位必须使用同一个登录用户名';profileLogins.set(item.person_id,item.username);}
 }
 const old=data.appointments.filter(a=>sameTerm(a,term)&&data.people.some(p=>p.id===a.person_id));
 const removed=old.filter(a=>!items.some(i=>i.person_id===a.person_id&&i.department===a.department&&i.position===a.position)).map(a=>({...a,name:data.people.find(p=>p.id===a.person_id)?.display_name}));
 return {term,data,items,removed};
}
export async function previewSemesterRoster(actor:Actor,body:any){
 requireRole(actor,'admin');const result=await plan(body,db);
 return {revision:result.data.revision,items:result.items.map(({person,...i})=>i),removed:result.removed,ready:result.items.every(i=>!i.issue)};
}
export async function applySemesterRoster(actor:Actor,body:any){
 requireRole(actor,'admin');
 return db.transaction(async tx=>{
   // Serialize roster application against profile/account/department edits.
   await tx.query('LOCK TABLE semester_structures,accounts,persons,department_terms,person_appointments IN SHARE ROW EXCLUSIVE MODE');
   const {term,data,items,removed}=await plan(body,tx);
   if(items.some(i=>i.issue))throw new BadRequestException('请先处理同名人员或用户名冲突，再保存任职表');
   const created:any[]=[],accountCache=new Map<string,any>();
   for(const item of items){
     if(!item.needsAccount)continue;
     const cacheKey=item.person_id||`new:${item.username}`;
     let linked=accountCache.get(cacheKey);
     if(!linked){
       const accountId=randomUUID(),personId=item.person_id||randomUUID();
       const hash=await bcrypt.hash('12345',12);
       await tx.query("INSERT INTO accounts(id,username,password_hash,display_name,identity,role) VALUES($1,$2,$3,$4,'观察员','guest')",[accountId,item.username,hash,item.name]);
       if(item.person_id)await tx.query('UPDATE persons SET account_id=$2 WHERE id=$1',[personId,accountId]);
       else await tx.query("INSERT INTO persons(id,account_id,display_name,identity) VALUES($1,$2,$3,'观察员')",[personId,accountId,item.name]);
       linked={person_id:personId,account_id:accountId,name:item.name,username:item.username};accountCache.set(cacheKey,linked);created.push(linked);
       await audit(tx,actor,'create','account',accountId,null,{display_name:item.name,username:item.username,source:'semester_roster'});
     }
     item.person_id=linked.person_id;
   }
   const affected=new Set([...data.appointments.filter(a=>sameTerm(a,term)&&data.people.some(p=>p.id===a.person_id)).map(a=>a.person_id),...items.map(i=>i.person_id)]);
   for(const personId of affected){
     const before=data.appointments.filter(a=>a.person_id===personId&&sameTerm(a,term));
     const after=items.filter(i=>i.person_id===personId);
     await tx.query('DELETE FROM person_appointments WHERE person_id=$1 AND department_term_id IN (SELECT id FROM department_terms WHERE semester_year=$2 AND semester_season=$3)',[personId,term.semester_year,term.semester_season]);
     for(const item of after){
       await tx.query('INSERT INTO department_terms(name,semester_year,semester_season) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[item.department,term.semester_year,term.semester_season]);
       await tx.query('INSERT INTO person_appointments(person_id,department_term_id,position) SELECT $1,id,$2 FROM department_terms WHERE name=$3 AND semester_year=$4 AND semester_season=$5',[personId,item.position,item.department,term.semester_year,term.semester_season]);
     }
     if(sameTerm(term,currentSemester())){
       const account=await one<any>('SELECT a.id,a.role FROM accounts a JOIN persons p ON p.account_id=a.id WHERE p.id=$1',[personId],tx);
       const state=termIdentity(after,data.structure),identity=account?.role==='admin'?'系统管理员':state.identity,department=state.org_unit;
       if(account)await tx.query('UPDATE accounts SET identity=$2,role=$3,org_unit=$4 WHERE id=$1',[account.id,identity,account.role==='admin'?'admin':state.role==='admin'?'staff':state.role,department]);
       await tx.query('UPDATE persons SET identity=$2,org_unit=$3 WHERE id=$1',[personId,identity,department]);
     }
     await tx.query('UPDATE persons SET version=version+1 WHERE id=$1',[personId]);
     await audit(tx,actor,'semester_appointments','person',personId,before,after.map(i=>({department:i.department,position:i.position,semester_year:term.semester_year,semester_season:term.semester_season})));
   }
   return {created,assigned:items.length,removed:removed.length};
 });
}
