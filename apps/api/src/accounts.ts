import { BadRequestException, ConflictException, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { config } from './config';
import { db, one } from './db';
import {seedAccountAppointment} from './directory';
import {currentSemester} from './semesters';
import {effectiveAccount,semesterStructure,selectPosition} from './semester-structure';
import {featureTags} from './identities';
import {managedOrganization} from './deployed-organization';

import {audit,requireRole,type Actor} from './security';

export async function bootstrapAdmin() {
  const existing = await one('SELECT id FROM accounts LIMIT 1');
  if (existing) return;
  const hash = await bcrypt.hash(config.bootstrapPassword, 12);
  const id=randomUUID();
  await db.transaction(async tx=>{await tx.query('INSERT INTO accounts(id,username,password_hash,role,display_name,identity) VALUES($1,$2,$3,$4,$5,$6)',
    [id, 'admin', hash, 'admin', '系统管理员','系统管理员']);await seedAccountAppointment({id,role:'admin',identity:'系统管理员',display_name:'系统管理员'},tx);});
  if (!config.production) console.log('Local bootstrap account: admin (password from BOOTSTRAP_ADMIN_PASSWORD, or admin12345)');
}

export async function activateAdministrator(body:any) {
  const digest=process.env.ORG_ACTIVATION_DIGEST;
  if(!managedOrganization||!digest||typeof body?.code!=='string'||body.code.length!==48||
    !timingSafeEqual(createHash('sha256').update(body.code).digest(),Buffer.from(digest,'hex'))) {
    throw new ForbiddenException('组织激活码无效');
  }
  if(typeof body.password!=='string'||Buffer.byteLength(body.password)<14||Buffer.byteLength(body.password)>72)
    throw new BadRequestException('密码至少 14 字节，最多 72 字节');
  await db.transaction(async tx=>{
    const claimed=await one('INSERT INTO deployment_activation(id) VALUES(1) ON CONFLICT DO NOTHING RETURNING id',[],tx);
    if(!claimed)throw new ConflictException('初始管理员已激活');
    const actor=await one<Actor>("UPDATE accounts SET password_hash=$1 WHERE username='admin' AND role='admin' AND deleted_at IS NULL RETURNING id,username,role,display_name,org_unit",[await bcrypt.hash(body.password,12)],tx);
    if(!actor)throw new ConflictException('初始管理员不可用');
    await tx.query('UPDATE ai_login_sessions SET closed_at=now() WHERE actor_id=$1 AND closed_at IS NULL',[actor.id]);
    await audit(tx,actor,'activate','account',actor.id,null,{activated:true});
  });
  return {activated:true};
}

export async function login(username: string, password: string) {
  if(typeof username!=='string'||typeof password!=='string'||username.length>80||password.length>1024)throw new UnauthorizedException('账号或密码错误，如果忘记密码请联系系统管理员重置');
  const account = await one<Actor & { password_hash: string }>(
    'SELECT id,username,password_hash,role,identity,display_name,org_unit FROM accounts WHERE username=$1 AND deleted_at IS NULL', [username]);
  if (!account || !(await bcrypt.compare(password, account.password_hash))) throw new UnauthorizedException('账号或密码错误，如果忘记密码请联系系统管理员重置');
  const session=randomUUID();
  await db.transaction(async tx=>{await tx.query('UPDATE ai_login_sessions SET closed_at=now() WHERE actor_id=$1 AND closed_at IS NULL',[account.id]);await tx.query('INSERT INTO ai_login_sessions(id,actor_id) VALUES($1,$2)',[session,account.id]);});
  const token = jwt.sign({ sub: account.id,sid:session }, config.jwtSecret, { expiresIn: '12h' });
  const { password_hash: _unused, ...actor } = account;
  // The session id is intentionally returned as a non-secret conversation key.
  // It lets the web client discard the previous AI context immediately after a
  // fresh login while the JWT still carries the same value for backend checks.
  return { token, actor:await effectiveAccount(actor), conversation_id: session };
}


export async function resolveActor(header?: string): Promise<Actor> {
  const token = header?.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) throw new UnauthorizedException('请先登录');
  let id: string,session:string|undefined;
  try { const claims=jwt.verify(token, config.jwtSecret) as jwt.JwtPayload;id=String(claims.sub);session=claims.sid; }
  catch { throw new UnauthorizedException('登录已过期'); }
  const actor = await one<Actor>('SELECT id,username,role,identity,display_name,org_unit FROM accounts WHERE id=$1 AND deleted_at IS NULL', [id]);
  if (!actor) throw new UnauthorizedException('账号不可用');
  // A password reset or a fresh login closes the old session. Checking the
  // session here makes that revocation effective immediately for every API,
  // rather than only for endpoints that happen to re-check the password.
  if (!session || !(await one('SELECT id FROM ai_login_sessions WHERE id=$1 AND actor_id=$2 AND closed_at IS NULL',[session,id])))
    throw new UnauthorizedException('登录已失效，请重新登录');
  return {...await effectiveAccount(actor),login_session:session};
}

function validUsername(value:unknown):string {
  if(typeof value!=='string')throw new BadRequestException('请输入登录用户名');
  const username=value.trim();
  if(!username||[...username].length>80||/[\u0000-\u001f\u007f]/u.test(username))throw new BadRequestException('用户名应为 1 至 80 个字，不能包含换行或控制字符');
  return username;
}

function usernameConflict(error:any):never {
  if(error?.code==='23505')throw new ConflictException('登录用户名已被使用，请换一个用户名；实名可以重复');
  throw error;
}

export async function createAccount(actor: Actor, body: any) {
  requireRole(actor, 'admin');
  const display_name=String(body.display_name||'').trim();
  const username=validUsername(typeof body.username==='string'&&!body.username.trim()?display_name:body.username??display_name);
  const org_unit=body.org_unit||null;
  const structure=await semesterStructure();
  const tags=featureTags(body.tags??[],structure.positions);
  const position=selectPosition(structure,body.identity??(org_unit?'':'观察员'),org_unit);
  const identity=position.name,role=position.role==='admin'&&identity!=='系统管理员'?'staff':position.role;
  const password = body.password || '12345';
  if (!username || !password || !display_name || !['admin','teacher','manager','staff','leader','secretary','guest'].includes(role))
    throw new BadRequestException('账号信息不完整');
  if (await one('SELECT id FROM accounts WHERE username=$1',[username])) throw new ConflictException('登录用户名已被使用，请换一个用户名；实名可以重复');
  if (String(password).length < 5) throw new BadRequestException('密码至少 5 位');
  const id = randomUUID();
  const hash=await bcrypt.hash(password,12);
  await db.transaction(async tx=>{await tx.query('INSERT INTO accounts(id,username,password_hash,role,identity,display_name,org_unit) VALUES($1,$2,$3,$4,$5,$6,$7)',[id,username,hash,role,identity,display_name,org_unit||null]);await seedAccountAppointment({id,role,identity,display_name,org_unit,tags},tx);await audit(tx,actor,'create','account',id,null,{username,role,identity,display_name,org_unit,tags});}).catch(usernameConflict);
  return { id, username, role, identity, display_name, org_unit: org_unit || null };
}

export async function updateAccount(actor: Actor, id: string, body: any) {
  requireRole(actor, 'admin');
  return db.transaction(async tx => {
    await tx.query('LOCK TABLE semester_structures IN SHARE MODE');
    const stored=await one<Actor>('SELECT id,username,role,identity,display_name,org_unit FROM accounts WHERE id=$1 AND deleted_at IS NULL FOR UPDATE',[id],tx);
    const before=stored?await effectiveAccount(stored,tx):null;
    if(!before) throw new BadRequestException('账号不存在');
    const display_name=String(body.display_name??before.display_name).trim();
    const username=validUsername(body.username??before.username);
    const org_unit=body.org_unit===undefined?before.org_unit:body.org_unit===null||body.org_unit===''?null:String(body.org_unit);
    const structure=await semesterStructure(currentSemester(),tx);
    const position=selectPosition(structure,body.identity??before.identity,org_unit);
    const identity=position.name,role=position.role==='admin'&&identity!=='系统管理员'?'staff':position.role;
    if(actor.id===id&&before.role==='admin'&&position.role!=='admin')throw new BadRequestException('不能移除自己当前的系统管理员身份，请由其他管理员调整');
    if(!display_name||!username) throw new BadRequestException('姓名和用户名不能为空');
    if(!['admin','teacher','manager','staff','leader','secretary','guest'].includes(role)) throw new BadRequestException('身份无效');
    if(username!==before.username&&await one('SELECT id FROM accounts WHERE username=$1 AND id<>$2',[username,id],tx))throw new ConflictException('登录用户名已被使用，请换一个用户名；实名可以重复');
    await tx.query('UPDATE accounts SET username=$2,display_name=$3,org_unit=$4,role=$5,identity=$6 WHERE id=$1',[id,username,display_name,org_unit,role,identity]);
    const person=await one<any>('SELECT id,version FROM persons WHERE account_id=$1 AND deleted_at IS NULL',[id],tx);
    if(person){
      await tx.query('UPDATE persons SET display_name=$2,org_unit=$3,identity=$4,version=version+1 WHERE id=$1',[person.id,display_name,org_unit,identity]);
      if(org_unit!==before.org_unit||identity!==before.identity){
      const term=currentSemester();
      await tx.query(`DELETE FROM person_appointments a USING department_terms d WHERE a.department_term_id=d.id AND a.person_id=$1 AND d.semester_year=$2 AND d.semester_season=$3 AND d.name=$4 AND a.position=$5`,[person.id,term.semester_year,term.semester_season,before.org_unit,before.identity]);
      if(org_unit){
        await tx.query('INSERT INTO department_terms(name,semester_year,semester_season) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[org_unit,term.semester_year,term.semester_season]);
        await tx.query('INSERT INTO person_appointments(person_id,department_term_id,position) SELECT $1,id,$2 FROM department_terms WHERE name=$3 AND semester_year=$4 AND semester_season=$5 ON CONFLICT DO NOTHING',[person.id,identity,org_unit,term.semester_year,term.semester_season]);
      }
      }
    }
    await audit(tx,actor,'update','account',id,before,{...before,username,display_name,org_unit,role,identity});
    const personVersion=person ? (await one<any>('SELECT version FROM persons WHERE id=$1',[person.id],tx))?.version : null;
    return {id,username,display_name,org_unit,role,identity,person_version:personVersion};
  }).catch(usernameConflict);
}

export async function changeUsername(actor:Actor, value:any) {
  const username=validUsername(value);
  return db.transaction(async tx=>{
    const before=await one<any>('SELECT id,username FROM accounts WHERE id=$1 AND deleted_at IS NULL FOR UPDATE',[actor.id],tx);if(!before)throw new UnauthorizedException('账号不可用');
    if(await one('SELECT id FROM accounts WHERE username=$1 AND id<>$2',[username,actor.id],tx))throw new ConflictException('登录用户名已被使用，请换一个用户名');
    if(before.username!==username){await tx.query('UPDATE accounts SET username=$2 WHERE id=$1',[actor.id,username]);await audit(tx,actor,'change_username','account',actor.id,before,{username});}return {username};
  }).catch(usernameConflict);
}

export async function deleteAccount(actor: Actor, id: string) {
  requireRole(actor,'admin');
  if(actor.id===id) throw new BadRequestException('不能删除当前登录账号');
  return db.transaction(async tx=>{
    const before=await one<any>('SELECT id,username,display_name FROM accounts WHERE id=$1 AND deleted_at IS NULL FOR UPDATE',[id],tx);
    if(!before) throw new BadRequestException('账号不存在');
    await tx.query('UPDATE accounts SET deleted_at=now() WHERE id=$1',[id]);
    await tx.query('UPDATE persons SET deleted_at=now() WHERE account_id=$1 AND deleted_at IS NULL',[id]);
    await tx.query('UPDATE ai_login_sessions SET closed_at=now() WHERE actor_id=$1 AND closed_at IS NULL',[id]);
    await audit(tx,actor,'delete','account',id,before,{deleted:true});
    return {id,deleted:true};
  });
}

export async function restoreAccount(actor:Actor,id:string){
  requireRole(actor,'admin');
  return db.transaction(async tx=>{
    const row=await one<any>('SELECT id,display_name,deleted_at FROM accounts WHERE id=$1 AND deleted_at IS NOT NULL AND purged_at IS NULL FOR UPDATE',[id],tx);
    if(!row)throw new BadRequestException('回收站中没有此账号');
    // Only restore the profile removed by this account deletion.
    await tx.query('UPDATE persons SET deleted_at=NULL WHERE account_id=$1 AND deleted_at=(SELECT deleted_at FROM accounts WHERE id=$1)',[id]);
    await tx.query('UPDATE accounts SET deleted_at=NULL WHERE id=$1',[id]);
    await tx.query('UPDATE ai_login_sessions SET closed_at=now() WHERE actor_id=$1 AND closed_at IS NULL',[id]);
    await audit(tx,actor,'restore','account',id,row,{deleted_at:null});
    return {id,restored:true};
  });
}

export async function changePassword(actor: Actor, currentPassword: string, newPassword: string) {
  if (typeof currentPassword !== 'string' || typeof newPassword !== 'string' || newPassword.length < 10)
    throw new BadRequestException('新密码至少 10 位');
  const account = await one<{password_hash:string}>('SELECT password_hash FROM accounts WHERE id=$1 AND deleted_at IS NULL',[actor.id]);
  if (!account || !(await bcrypt.compare(currentPassword,account.password_hash))) throw new UnauthorizedException('原密码错误');
  if (await bcrypt.compare(newPassword,account.password_hash)) throw new BadRequestException('新密码不能与原密码相同');
  const hash=await bcrypt.hash(newPassword,12);
  await db.transaction(async tx => {
    const updated=await tx.query('UPDATE accounts SET password_hash=$2 WHERE id=$1 AND password_hash=$3 AND deleted_at IS NULL RETURNING id',[actor.id,hash,account.password_hash]);
    if(!updated.rows.length)throw new ConflictException('密码已被更改，请重新登录后操作');
    await tx.query('UPDATE ai_login_sessions SET closed_at=now() WHERE actor_id=$1 AND closed_at IS NULL AND id<>$2::uuid',[actor.id,actor.login_session||null]);
    await audit(tx,actor,'change_password','account',actor.id,null,{changed:true});
  });
  return {changed:true};
}

export async function resetAccountPassword(actor: Actor, id: string) {
  requireRole(actor, 'admin');
  return db.transaction(async tx => {
    const account = await one<any>('SELECT id,username,display_name FROM accounts WHERE id=$1 AND deleted_at IS NULL FOR UPDATE', [id], tx);
    if (!account) throw new BadRequestException('账号不存在');
    const hash = await bcrypt.hash('12345', 12);
    await tx.query('UPDATE accounts SET password_hash=$2 WHERE id=$1', [id, hash]);
    await tx.query('UPDATE ai_login_sessions SET closed_at=now() WHERE actor_id=$1 AND closed_at IS NULL', [id]);
    await audit(tx, actor, 'reset_password', 'account', id, null, { reset: true, default_password: true });
    return { id, username: account.username, display_name: account.display_name, reset: true };
  });
}
