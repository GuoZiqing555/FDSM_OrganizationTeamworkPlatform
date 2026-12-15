import {installTestOrganization} from '../../../scripts/test-organization.mjs';
import {beforeAll,afterAll,it,expect,vi} from 'vitest';
import {PGlite} from '@electric-sql/pglite';
import {randomUUID} from 'node:crypto';
import bcrypt from 'bcryptjs';
import * as schemas from './schema';
import {currentSemester} from './semesters';
const storage=vi.hoisted(()=>({client:null as any}));
vi.mock('./db',()=>({db:{query:(sql:string,args?:any[])=>storage.client.query(sql,args),transaction:(fn:any)=>storage.client.transaction(fn)},many:async(sql:string,args:any[]=[],tx:any=storage.client)=>(await tx.query(sql,args)).rows,one:async(sql:string,args:any[]=[],tx:any=storage.client)=>(await tx.query(sql,args)).rows[0]??null}));
import {semesterRoster,previewSemesterRoster,applySemesterRoster} from './semester-roster';
import {Actor} from './security';
import {createAccount, deleteAccount} from './accounts';
import {personDirectoryDetail,saveAppointments} from './directory';
import {createPersonProfile} from './people';
let admin:Actor;
const term=currentSemester(),past={semester_year:term.semester_year-1,semester_season:term.semester_season};
const query=async(sql:string,args:any[]=[])=> (await storage.client.query(sql,args)).rows;
const entry=(name:string,position='干事',department='培训部',extra:any={})=>({key:randomUUID(),name,department,position,...extra});
const payload=async(entries:any[],semester:any=term)=>{const roster=await semesterRoster(admin,semester);return {...semester,revision:roster.revision,entries:[...roster.entries,...entries]};};
beforeAll(async()=>{storage.client=new PGlite();await storage.client.exec(schemas.schema);await installTestOrganization(storage.client);const id=randomUUID();await query("INSERT INTO accounts(id,username,password_hash,role,identity,display_name) VALUES($1,'roster-admin','test','admin','系统管理员','管理员')",[id]);admin={id,username:'roster-admin',display_name:'管理员',role:'admin',identity:'系统管理员',org_unit:null};},30000);
afterAll(async()=>{await storage.client?.close();});

it('previews without writes; creates one account for a person with multiple positions and records history',async()=>{
 const body=await payload([entry('新增任职甲'),entry('新增任职甲','部长助理','实践部')]);
 expect((await previewSemesterRoster(admin,body)).ready).toBe(true);
 expect((await query("SELECT id FROM accounts WHERE display_name='新增任职甲'")).length).toBe(0);
 const result=await applySemesterRoster(admin,body);expect(result.created).toHaveLength(1);
 const account=(await query('SELECT * FROM accounts WHERE id=$1',[result.created[0].account_id]))[0];expect(account.username).toBe('新增任职甲');expect(account.identity).toBe('部长助理');expect(await bcrypt.compare('12345',account.password_hash)).toBe(true);
 const person=await personDirectoryDetail(admin,account.id);expect(person.current_appointments).toHaveLength(2);
 expect((await query("SELECT id FROM audit_logs WHERE entity_id=$1 AND action='semester_appointments'",[person.id])).length).toBe(1);
 await expect(applySemesterRoster(admin,body)).rejects.toThrow('已变化');
});
it('asks for namesake resolution and never changes real names; deleted accounts reserve usernames',async()=>{
 const first=await createAccount(admin,{display_name:'同名任职',username:'same-a',identity:'干事',org_unit:'培训部'});await createAccount(admin,{display_name:'同名任职',username:'same-b',identity:'干事',org_unit:'实践部'});
 const body=await payload([entry('同名任职','部长','组织部')]);let preview=await previewSemesterRoster(admin,body);expect(preview.ready).toBe(false);expect(preview.items.at(-1)?.candidates).toHaveLength(2);
 await expect(applySemesterRoster(admin,body)).rejects.toThrow('同名');
 const person=await personDirectoryDetail(admin,first.id);body.entries.at(-1).choice=person.id;
 expect((await previewSemesterRoster(admin,body)).ready).toBe(true);await applySemesterRoster(admin,body);
 expect((await personDirectoryDetail(admin,first.id)).current_appointments.some(a=>a.department==='组织部')).toBe(true);
 const old=await createAccount(admin,{display_name:'已离开同名'});await deleteAccount(admin,old.id);
 const fresh=await payload([entry('已离开同名')]);preview=await previewSemesterRoster(admin,fresh);expect(preview.items.at(-1)?.candidates).toHaveLength(0);expect(preview.ready).toBe(false);
 fresh.entries.at(-1).username='新同学登录名';const created=await applySemesterRoster(admin,fresh);expect(created.created[0].name).toBe('已离开同名');
});
it('does not infer seniority from job titles and still allows a distinct namesake',async()=>{
 const old=await createAccount(admin,{display_name:'同名新生',identity:'干事',org_unit:'培训部'});const person=await personDirectoryDetail(admin,old.id);
 await saveAppointments(admin,old.id,{expected_version:person.version,appointments:[{...past,department:'培训部',position:'副部长'}]});
 const body=await payload([entry('同名新生')]);expect((await previewSemesterRoster(admin,body)).ready).toBe(true);
 body.entries.at(-1).choice='new';body.entries.at(-1).username='新生个人账号';const result=await applySemesterRoster(admin,body);expect(result.created[0].account_id).not.toBe(old.id);expect(result.created[0].name).toBe('同名新生');expect((await personDirectoryDetail(admin,old.id)).appointments).toHaveLength(1);
});
it('edits past appointments without changing current roles, and links profiles without duplicate people',async()=>{
 const account=await createAccount(admin,{display_name:'现任部长',identity:'部长',org_unit:'组织部'});const profile=await createPersonProfile(admin,{display_name:'历史档案'});
 const body=await payload([entry('现任部长'),entry('历史档案')],past);const applied=await applySemesterRoster(admin,body);expect(applied.created[0].person_id).toBe(profile.id);
 expect((await personDirectoryDetail(admin,account.id)).identity).toBe('部长');const linked=await personDirectoryDetail(admin,profile.id);expect(linked.current_appointments).toHaveLength(0);expect(linked.identity).toBe('观察员');expect((await query('SELECT id FROM persons WHERE display_name=$1',['历史档案'])).length).toBe(1);
 const next=await semesterRoster(admin,past);await applySemesterRoster(admin,{...past,revision:next.revision,entries:next.entries.filter((e:any)=>e.name!=='现任部长')});expect((await personDirectoryDetail(admin,account.id)).current_appointments[0].position).toBe('部长');
});
it('removing the last current appointment clears current role, retains past history and preserves system admin access',async()=>{
 const user=await createAccount(admin,{display_name:'卸任部长',identity:'部长',org_unit:'实践部'});const detail=await personDirectoryDetail(admin,user.id);await saveAppointments(admin,user.id,{expected_version:detail.version,appointments:[...detail.appointments,{...past,department:'培训部',position:'干事'}]});
 const sys=await createAccount(admin,{display_name:'保留系统管理员',identity:'系统管理员',org_unit:'培训部'});
 const roster=await semesterRoster(admin,term);await applySemesterRoster(admin,{...term,revision:roster.revision,entries:roster.entries.filter((e:any)=>!['卸任部长','保留系统管理员'].includes(e.name))});
 expect((await personDirectoryDetail(admin,user.id)).identity).toBe('观察员');expect((await personDirectoryDetail(admin,user.id)).appointments).toHaveLength(1);expect((await personDirectoryDetail(admin,sys.id)).identity).toBe('系统管理员');
});
it('enforces admin authorization and rejects invalid or duplicate entries before any mutation',async()=>{
 await expect(semesterRoster({...admin,role:'manager'},term)).rejects.toThrow('权限');
 const body=await payload([entry('重复名字'),entry('重复名字')]);expect((await previewSemesterRoster(admin,body)).ready).toBe(false);await expect(applySemesterRoster(admin,body)).rejects.toThrow();expect((await query("SELECT id FROM accounts WHERE display_name='重复名字'")).length).toBe(0);
 const invalid=await payload([entry('无效部门','干事','不存在的部门')]);await expect(previewSemesterRoster(admin,invalid)).rejects.toThrow('部门不存在');
});
