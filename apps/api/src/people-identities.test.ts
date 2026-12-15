import {installTestOrganization,IDENTITIES,identityRole} from '../../../scripts/test-organization.mjs';
import {beforeAll,afterAll,describe,it,expect,vi} from 'vitest';
import {PGlite} from '@electric-sql/pglite';
import {randomUUID} from 'node:crypto';
import * as schemas from './schema';
import {currentSemester} from './semesters';

const storage=vi.hoisted(()=>({client:null as any}));
vi.mock('./db',()=>({
 db:{query:(sql:string,args?:any[])=>storage.client.query(sql,args),transaction:(fn:any)=>storage.client.transaction(fn)},
 many:async(sql:string,args:any[]=[],tx:any=storage.client)=>(await tx.query(sql,args)).rows,
 one:async(sql:string,args:any[]=[],tx:any=storage.client)=>(await tx.query(sql,args)).rows[0]??null
}));
import {Actor} from './security';
import {createAccount, updateAccount, deleteAccount} from './accounts';
import {directoryPeople,personDirectoryDetail,saveProfileTags,saveAppointments} from './directory';
import {createPersonProfile,listPersonProfiles,deletePersonProfile,personProfile} from './people';
import {processScheduledNotifications} from './outbox';
import {taskVisible} from './task-features';

let admin:Actor;
const term=currentSemester();
const query=async(sql:string,args:any[]=[])=> (await storage.client.query(sql,args)).rows;
beforeAll(async()=>{
 storage.client=new PGlite();
 await storage.client.exec(schemas.schema);await installTestOrganization(storage.client);
 const id=randomUUID();
 await query("INSERT INTO accounts(id,username,password_hash,role,identity,display_name) VALUES($1,'test-admin','test','admin','系统管理员','管理员')",[id]);
 admin={id,username:'test-admin',display_name:'管理员',role:'admin',identity:'系统管理员',org_unit:null};
},30000);
afterAll(async()=>{await storage.client?.close();});

describe('identities, feature tags and visible people',()=>{
 it('supports all ten identities and uses server-selected permission groups',async()=>{
   for(const identity of IDENTITIES){
     const created=await createAccount(admin,{display_name:'身份-'+identity,identity,role:'admin',...(['观察员','系统管理员'].includes(identity)?{}:{org_unit:'培训部'})});
     expect(created.identity).toBe(identity);expect(created.role).toBe(identityRole[identity]);
     const detail=await personDirectoryDetail(admin,created.id);
     expect(detail.identity).toBe(identity);expect(detail.tags).toEqual([]);
     if(detail.appointments.length)expect(detail.appointments[0].position).toBe(identity);
   }
 },30000);
 it('defaults pure volunteers to observers, excludes volunteer-only tags on request and allows empty tags',async()=>{
   const volunteer=await createAccount(admin,{display_name:'纯志愿者',tags:['志愿者']});
   expect(volunteer.identity).toBe('观察员');expect(volunteer.role).toBe('guest');
   const rows=await directoryPeople(admin,{hide_volunteer_only:'true'});
   expect(rows.some(p=>p.id===volunteer.id)).toBe(false);
   expect((await directoryPeople(admin,{tag:'志愿者'})).some(p=>p.id===volunteer.id)).toBe(true);
   let person=await personDirectoryDetail(admin,volunteer.id);
   await saveProfileTags(admin,volunteer.id,{expected_version:person.version,tags:['志愿者','摄影师']});
   expect((await directoryPeople(admin,{hide_volunteer_only:'true'})).some(p=>p.id===volunteer.id)).toBe(true);
   person=await personDirectoryDetail(admin,volunteer.id);
   await expect(saveProfileTags(admin,volunteer.id,{expected_version:person.version,tags:['系统管理员']})).rejects.toThrow('职务');
   await saveProfileTags(admin,volunteer.id,{expected_version:person.version,tags:[]});
   expect((await personDirectoryDetail(admin,volunteer.id)).tags).toEqual([]);
   expect(await taskVisible({...admin,role:'manager',identity:'副部长'},{workspace:{allowed_tags:['副部长']}})).toBe(true);
   expect(await taskVisible({...admin,role:'guest',identity:'观察员'},{workspace:{allowed_tags:['副部长']}})).toBe(false);
 });
 it('separates identity filters from feature tags and preserves history on a name edit',async()=>{
   const member=await createAccount(admin,{display_name:'任职测试',identity:'部长助理',org_unit:'培训部'});
   const detail=await personDirectoryDetail(admin,member.id);
   const history=[{...term,department:'培训部',position:'副部长'},{semester_year:2023,semester_season:'spring',department:'实践部',position:'干事'}];
   await saveAppointments(admin,member.id,{expected_version:detail.version,appointments:history});
   const before=await personDirectoryDetail(admin,member.id);
   expect(before.identity).toBe('副部长');
   await updateAccount(admin,member.id,{display_name:'任职改名'});
   const after=await personDirectoryDetail(admin,member.id);
   expect(after.appointments).toEqual(before.appointments);
   expect((await directoryPeople(admin,{identity:'副部长',semester_year:term.semester_year,semester_season:term.semester_season})).some(p=>p.id===member.id)).toBe(true);
   expect((await directoryPeople(admin,{tag:'副部长'})).some(p=>p.id===member.id)).toBe(false);
 });
 it('excludes deleted accounts even when a legacy profile was not tombstoned; deletes standalone profiles without touching a namesake',async()=>{
   const account=await createAccount(admin,{display_name:'同名档案',identity:'干事',org_unit:'培训部'});
   const profile=await createPersonProfile(admin,{display_name:'同名档案',identity:'干事',org_unit:'培训部'});
   expect((await directoryPeople(admin)).some(p=>p.person_id===profile.id)).toBe(false);
   await deleteAccount(admin,account.id);
   await query('UPDATE persons SET deleted_at=NULL WHERE account_id=$1',[account.id]);
   expect((await directoryPeople(admin,{})).some(p=>p.id===account.id)).toBe(false);
   expect((await listPersonProfiles(admin)).some(p=>p.account_id===account.id)).toBe(false);
   await expect(personProfile(admin,(await query('SELECT id FROM persons WHERE account_id=$1',[account.id]))[0].id)).rejects.toThrow('不存在');
   expect((await personDirectoryDetail(admin,profile.id)).display_name).toBe('同名档案');
   await deletePersonProfile(admin,profile.id);
   expect((await directoryPeople(admin,{})).some(p=>p.person_id===profile.id)).toBe(false);
 });
});

describe('scheduled event reminders',()=>{
 it('notifies only eligible appointments in linked units at 7/1/0 days exactly once per event',async()=>{
   // Use a separate semester to isolate recipients created in preceding tests.
   const semester={semester_year:2031,semester_season:'spring'};
   const make=async(name:string,identity:string,department:string)=>{
     const user=await createAccount(admin,{display_name:name,identity,org_unit:department});
     const detail=await personDirectoryDetail(admin,user.id);
     await saveAppointments(admin,user.id,{expected_version:detail.version,appointments:[{...semester,department,position:identity}]});return user.id;
   };
   const head=await make('提醒部长','部长','培训部');
   const teacher=await make('提醒老师','指导老师','秘书团&指导老师');
   const secretary=await make('提醒秘书长','秘书长','秘书团&指导老师');
   const deputy=await make('提醒副秘书长','副秘书长','秘书团&指导老师');
   const member=await make('提醒秘书团成员','干事','秘书团&指导老师');
   await make('普通干事','干事','培训部');
   const deleted=await make('已删除老师','指导老师','秘书团&指导老师');await deleteAccount(admin,deleted);
   const project=randomUUID();await query("INSERT INTO projects(id,name,owner_org_unit,semester_year,semester_season) VALUES($1,'提醒项目','培训部',2031,'spring')",[project]);
   const expected=[head,teacher,secretary,deputy].sort();
   for(const days of [7,1,0,2]){
     const day=new Date();day.setDate(day.getDate()+days);
     const date=[day.getFullYear(),String(day.getMonth()+1).padStart(2,'0'),String(day.getDate()).padStart(2,'0')].join('-');
     const id=randomUUID();await query("INSERT INTO events(id,project_id,canonical_name,time_spec) VALUES($1,$2,'同名活动',$3)",[id,project,JSON.stringify({date:{value:date,certainty:'confirmed'}})]);
     await processScheduledNotifications();await processScheduledNotifications();
     expect((await query("SELECT recipient_id FROM notifications WHERE href=$1 AND kind='event_approaching'",['/events/'+id])).map((x:any)=>x.recipient_id).sort()).toEqual(days===2?[]:expected);
   }
 },30000);
});
