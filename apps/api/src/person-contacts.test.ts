import {installTestOrganization} from '../../../scripts/test-organization.mjs';
import {beforeAll,afterAll,it,expect,vi} from 'vitest';
import {PGlite} from '@electric-sql/pglite';
import {randomUUID} from 'node:crypto';
import * as schemas from './schema';
import {currentSemester} from './semesters';
const storage=vi.hoisted(()=>({client:null as any}));
vi.mock('./db',()=>({db:{query:(sql:string,args?:any[])=>storage.client.query(sql,args),transaction:(fn:any)=>storage.client.transaction(fn)},many:async(sql:string,args:any[]=[],tx:any=storage.client)=>(await tx.query(sql,args)).rows,one:async(sql:string,args:any[]=[],tx:any=storage.client)=>(await tx.query(sql,args)).rows[0]??null}));
import {personContacts,saveMyContacts,savePersonContacts,mayReadContacts} from './person-contacts';
import {Actor} from './security';
import {createAccount, deleteAccount} from './accounts';
import {personDirectoryDetail,saveAppointments,directoryPeople} from './directory';
import {personProfile,updatePersonProfile} from './people';
let admin:Actor,owner:Actor,member:Actor;
const query=async(sql:string,args:any[]=[])=> (await storage.client.query(sql,args)).rows;
const privateFields={student_no:'20260000001',wechat:'personal-wechat',phone:'+86 13800000001'};
beforeAll(async()=>{storage.client=new PGlite();await storage.client.exec(schemas.schema);await installTestOrganization(storage.client);const id=randomUUID();await query("INSERT INTO accounts(id,username,password_hash,role,identity,display_name) VALUES($1,'contacts-admin','test','admin','系统管理员','管理员')",[id]);admin={id,username:'contacts-admin',display_name:'管理员',role:'admin',identity:'系统管理员',org_unit:null};owner=await createAccount(admin,{display_name:'联系方式本人',identity:'干事',org_unit:'培训部'}) as Actor;member=await createAccount(admin,{display_name:'普通同事',identity:'干事',org_unit:'实践部'}) as Actor;},30000);
afterAll(async()=>{await storage.client?.close();});
it('allows self edits, preserves leading zeroes, rejects stale writes and logs no private values',async()=>{
 expect((await personContacts(owner,owner.id)).version).toBe(0);
 const saved=await saveMyContacts(owner,{...privateFields,expected_version:0,person_id:member.id});expect(saved).toMatchObject({...privateFields,version:1});
 expect((await personContacts(member,member.id)).phone).toBeNull();
 await expect(saveMyContacts(owner,{...privateFields,expected_version:0})).rejects.toThrow('已更新');
 const logs=JSON.stringify(await query("SELECT before_data,after_data FROM audit_logs WHERE action='update_contacts'"));for(const field of Object.values(privateFields))expect(logs).not.toContain(field);expect(logs).toContain('changed_fields');
});
it('denies ordinary staff and managers; allows administrators, teachers, secretariat and leaders',async()=>{
 for(const actor of [member,{...member,role:'manager'} as Actor])await expect(personContacts(actor,owner.id)).rejects.toThrow('权限');
 expect(await personContacts(admin,owner.id)).toMatchObject(privateFields);
 for(const role of ['teacher','secretary','leader'] as const)expect(await personContacts({...member,role},owner.id)).toMatchObject(privateFields);
 const secretariat=await createAccount(admin,{display_name:'秘书团干事',identity:'干事',org_unit:'秘书团&指导老师'}) as Actor;
 await expect(personContacts(secretariat,owner.id)).rejects.toThrow('权限');
 const detail=await personDirectoryDetail(admin,secretariat.id),term=currentSemester();
 await saveAppointments(admin,secretariat.id,{expected_version:detail.version,appointments:[{semester_year:term.semester_year-1,semester_season:term.semester_season,department:'秘书团&指导老师',position:'干事'}]});
 expect(await mayReadContacts(secretariat,owner.id)).toBe(false);
});
it('supports a public cohort year with admin-only updates to other accounts',async()=>{
 await expect(savePersonContacts(member,owner.id,{...privateFields,expected_version:1,enrollment_year:2024})).rejects.toThrow();
 await expect(savePersonContacts(admin,owner.id,{...privateFields,expected_version:1,enrollment_year:24})).rejects.toThrow('年份');
 const bySelf=await saveMyContacts(owner,{...privateFields,expected_version:1,enrollment_year:2023});
 expect(bySelf.enrollment_year).toBe(2023);
 const byAdmin=await savePersonContacts(admin,owner.id,{...privateFields,expected_version:bySelf.version,enrollment_year:2024});
 expect((await personDirectoryDetail(member,owner.id)).enrollment_year).toBe(2024);
 expect(byAdmin.enrollment_year).toBe(2024);
});
it('never includes contact values in general directory, profile, edit results or ordinary audit records',async()=>{
 const detail=await personDirectoryDetail(member,owner.id),profile=await personProfile(admin,owner.id);
 expect(detail).not.toHaveProperty('student_no');expect(profile).not.toHaveProperty('student_no');
 const result=await updatePersonProfile(admin,detail.id,{display_name:detail.display_name,expected_version:detail.version});
 for(const output of [detail,profile,result,await directoryPeople(member),await query('SELECT before_data,after_data FROM audit_logs')])for(const field of Object.values(privateFields))expect(JSON.stringify(output)).not.toContain(field);
});
it('validates values and rolls back conflicting student numbers; permits clearing optional fields',async()=>{
 await expect(saveMyContacts(member,{...privateFields,expected_version:0})).rejects.toThrow('学号已被使用');expect((await personContacts(member,member.id)).version).toBe(0);
 await expect(saveMyContacts(member,{...privateFields,phone:'<script>',expected_version:0})).rejects.toThrow('电话号码');
 const saved=await saveMyContacts(member,{student_no:'0012345',wechat:'',phone:'',expected_version:0});expect(saved.student_no).toBe('0012345');
 expect(await saveMyContacts(member,{student_no:'',wechat:'',phone:'',expected_version:1})).toMatchObject({student_no:null,wechat:null,phone:null,version:2});
 await deleteAccount(admin,member.id);await expect(personContacts({...owner,role:'teacher'},member.id)).rejects.toThrow('不存在');
});
