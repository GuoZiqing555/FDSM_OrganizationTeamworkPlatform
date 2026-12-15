import { BadRequestException, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import ExcelJS from 'exceljs';
import { db, many, one, SqlClient } from './db';
import {Actor, audit, requireRole} from './security';
import {deleteAccount} from './accounts';
import {currentSemester} from './semesters';
import {featureTags} from './identities';
import {selectPosition,semesterStructure} from './semester-structure';
import {resolvePerson} from './directory';

export async function listPersonProfiles(actor: Actor) {
  requireRole(actor, 'admin', 'manager', 'teacher');
  return many("SELECT p.id,p.display_name,p.org_unit,p.status,p.version,p.account_id,p.created_at,p.identity FROM persons p LEFT JOIN accounts a ON a.id=p.account_id WHERE p.deleted_at IS NULL AND p.status='active' AND (p.account_id IS NULL OR (a.id IS NOT NULL AND a.deleted_at IS NULL)) ORDER BY p.display_name,p.id");
}

export async function personProfile(actor: Actor, id: string) {
  requireRole(actor, 'admin', 'manager', 'teacher', 'secretary', 'staff', 'leader', 'guest');
  const person = await resolvePerson(id);
  const tags = await many('SELECT t.id,t.name,t.tag_type FROM tags t JOIN person_tags pt ON pt.tag_id=t.id WHERE pt.person_id=$1', [id]);
  return { ...person, tags };
}

async function addTags(tx: SqlClient, personId: string, names: string[]) {
  for (const name of names) {
    const trimmed = name.trim();
    if (!trimmed) continue;
    let tag = await one<any>('SELECT id FROM tags WHERE name=$1', [trimmed], tx);
    if (!tag) {
      const id = randomUUID();
      await tx.query('INSERT INTO tags(id,name) VALUES($1,$2) ON CONFLICT(name) DO NOTHING', [id, trimmed]);
      tag = await one<any>('SELECT id FROM tags WHERE name=$1', [trimmed], tx);
    }
    await tx.query('INSERT INTO person_tags(person_id,tag_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [personId, tag.id]);
  }
}

export async function createPersonProfile(actor: Actor, body: any, tx: SqlClient = db, sourceId: string | null = null, proposalId: string | null = null) {
  requireRole(actor, 'admin', 'manager');
  const name = String(body.display_name || '').trim();
  if (!name) throw new BadRequestException('姓名不能为空');
  const id = randomUUID();
  const structure=await semesterStructure(currentSemester(),tx);
  const tags=featureTags(body.tags??[],structure.positions);
  const identity=body.identity?selectPosition(structure,body.identity,body.org_unit||null).name:'观察员';
  await tx.query('INSERT INTO persons(id,display_name,student_no,org_unit,identity) VALUES($1,$2,$3,$4,$5)',
    [id,name,body.student_no || null,body.org_unit || null,identity]);
  await addTags(tx,id,tags);
  if(body.org_unit&&body.identity){const term=currentSemester();await tx.query('INSERT INTO department_terms(name,semester_year,semester_season) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[body.org_unit,term.semester_year,term.semester_season]);await tx.query('INSERT INTO person_appointments(person_id,department_term_id,position) SELECT $1,id,$5 FROM department_terms WHERE name=$2 AND semester_year=$3 AND semester_season=$4',[id,body.org_unit,term.semester_year,term.semester_season,identity]);}
  await audit(tx,actor,'create','person',id,null,{display_name:name,org_unit:body.org_unit,tags:body.tags},sourceId,proposalId);
  return { id, display_name:name, org_unit:body.org_unit || null, version:1 };
}

export async function updatePersonProfile(actor: Actor, id: string, body: any, tx: SqlClient = db, sourceId: string | null = null, proposalId: string | null = null) {
  requireRole(actor, 'admin', 'manager');
  const before = await resolvePerson(id,tx);
  const tags=featureTags(body.tags??[],(await semesterStructure(currentSemester(),tx)).positions);
  if (body.expected_version !== before.version) throw new BadRequestException('人员档案已更新，请重新确认');
  const after = { ...before, display_name:body.display_name ?? before.display_name,
    org_unit:body.org_unit ?? before.org_unit, version:before.version+1 };
  await tx.query('UPDATE persons SET display_name=$2,org_unit=$3,version=$4 WHERE id=$1',
    [id,after.display_name,after.org_unit,after.version]);
  await addTags(tx,id,tags);
  await audit(tx,actor,'update','person',id,before,{...after,tags:body.tags},sourceId,proposalId);
  return after;
}

export async function deletePersonProfile(actor:Actor,id:string){
 requireRole(actor,'admin');
 const person=await resolvePerson(id);
 if(person.account_id)return deleteAccount(actor,person.account_id);
 return db.transaction(async tx=>{await tx.query('UPDATE persons SET deleted_at=now(),version=version+1 WHERE id=$1',[person.id]);await audit(tx,actor,'delete','person',person.id,person,{deleted:true});return {id:person.id,deleted:true};});
}

export interface ImportedPersonRow { anchor:string; display_name:string; student_no:string|null; org_unit:string|null; tags:string[]; raw:string }

export async function parsePeopleWorkbook(buffer: Buffer): Promise<ImportedPersonRow[]> {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(buffer as any);
  const sheet = book.worksheets[0];
  if (!sheet) throw new BadRequestException('工作簿没有工作表');
  const headers = new Map<string,number>();
  sheet.getRow(1).eachCell((cell,col) => headers.set(cell.text.trim(),col));
  const col = (names:string[]) => names.map(name=>headers.get(name)).find(Boolean) || 0;
  const nameCol = col(['姓名','名字','名称']);
  const noCol = col(['学号','工号','编号']);
  const orgCol = col(['部门','所属部门','单位']);
  const tagsCol = col(['标签','人员标签']);
  if (!nameCol) throw new BadRequestException('需要“姓名”列');
  if (sheet.rowCount > 1001) throw new BadRequestException('单次最多导入 1000 人');
  const rows: ImportedPersonRow[] = [];
  for (let n=2;n<=sheet.rowCount;n++) {
    const row = sheet.getRow(n);
    const displayName = row.getCell(nameCol).text.trim();
    if (!displayName) continue;
    const studentNo = noCol ? row.getCell(noCol).text.trim() : '';
    const orgUnit = orgCol ? row.getCell(orgCol).text.trim() : '';
    const tags = tagsCol ? row.getCell(tagsCol).text.split(/[,，、;；]/).map(x=>x.trim()).filter(Boolean) : [];
    const anchor = `R${String(n).padStart(3,'0')}`;
    rows.push({ anchor, display_name:displayName, student_no:studentNo || null,
      org_unit:orgUnit || null, tags, raw:`姓名=${displayName}；学号=${studentNo || '未提供'}；部门=${orgUnit || '未提供'}；标签=${tags.join('、') || '无'}` });
  }
  if (!rows.length) throw new BadRequestException('没有可导入的人员行');
  return rows;
}
