import {BadRequestException,ConflictException,ForbiddenException,NotFoundException} from '@nestjs/common';
import {db,one} from './db';
import {Actor,audit,requireRole} from './security';
import {canAccessOrganizationPermission} from './organization-permissions';

export async function mayReadContacts(actor:Actor,accountId:string|null){
 if(actor.anonymous)return false;
 return accountId===actor.id||canAccessOrganizationPermission(actor,'contacts_view');
}
export async function personContacts(actor:Actor,id:string){
 const person=await one<any>(`SELECT p.id,p.account_id FROM persons p LEFT JOIN accounts a ON a.id=p.account_id WHERE (p.id=$1 OR p.account_id=$1) AND p.deleted_at IS NULL AND p.status='active' AND (p.account_id IS NULL OR a.deleted_at IS NULL)`,[id]);
 if(!person)throw new NotFoundException('人员档案不存在');
 if(!await mayReadContacts(actor,person.account_id))throw new ForbiddenException('没有查看联系方式的权限');
 return one<any>('SELECT p.student_no,p.enrollment_year,c.wechat,c.phone,COALESCE(c.version,0) AS version FROM persons p LEFT JOIN person_contacts c ON c.person_id=p.id WHERE p.id=$1',[person.id]);
}
export async function saveMyContacts(actor:Actor,body:any){
 return saveContacts(actor,actor.id,body);
}

export async function savePersonContacts(actor:Actor,id:string,body:any){
 requireRole(actor,'admin');
 return saveContacts(actor,id,body);
}

async function saveContacts(actor:Actor,id:string,body:any){
 const values:Record<string,string|null>={};
 for(const [key,max] of [['student_no',40],['wechat',80],['phone',40]] as const){
   const value=body?.[key];if(value!==null&&typeof value!=='string')throw new BadRequestException('请填写学号、微信和电话号码，可留空');
   const text=(value||'').trim();if(text.length>max||/[\u0000-\u001f\u007f]/.test(text))throw new BadRequestException('信息过长或包含无效字符');values[key]=text||null;
 }
 if(values.phone&&!/^[+\d\s()（）-]+$/.test(values.phone))throw new BadRequestException('电话号码只支持数字、空格、加号、括号和短横线');
 const year=body.enrollment_year;
 if(year!==undefined&&year!==null&&(!Number.isInteger(year)||year<1900||year>2199))throw new BadRequestException('请输入四位年级年份，例如 2024');
 try{return await db.transaction(async tx=>{
   const p=await one<any>(`SELECT p.id,p.student_no,p.enrollment_year FROM persons p LEFT JOIN accounts a ON a.id=p.account_id
    WHERE (p.id=$1 OR p.account_id=$1) AND p.deleted_at IS NULL AND p.status='active'
    AND (p.account_id IS NULL OR a.deleted_at IS NULL) FOR UPDATE OF p`,[id],tx);
   if(!p)throw new NotFoundException('个人档案不存在');
   const before=await one<any>('SELECT * FROM person_contacts WHERE person_id=$1',[p.id],tx);
   if(body.expected_version!==(before?.version||0))throw new ConflictException('联系方式已更新，请刷新后重试');
   const enrollmentYear=year===undefined?p.enrollment_year:year;
   await tx.query('UPDATE persons SET student_no=$2,enrollment_year=$3 WHERE id=$1',[p.id,values.student_no,enrollmentYear]);
   const result=await one<any>('INSERT INTO person_contacts(person_id,wechat,phone,version) VALUES($1,$2,$3,1) ON CONFLICT(person_id) DO UPDATE SET wechat=$2,phone=$3,version=person_contacts.version+1 RETURNING wechat,phone,version',[p.id,values.wechat,values.phone],tx);
   // Administrative audit remains useful without revealing private field values.
   const changedFields=Object.keys(values).filter(k=>values[k]!==((k==='student_no'?p.student_no:before?.[k])||null));
   if(enrollmentYear!==p.enrollment_year)changedFields.push('enrollment_year');
   await audit(tx,actor,'update_contacts','person',p.id,null,{changed_fields:changedFields});
   return {...result,student_no:values.student_no,enrollment_year:enrollmentYear};
 });}catch(e:any){if(e.code==='23505')throw new ConflictException('学号已被使用，请核对后再保存');throw e;}
}
