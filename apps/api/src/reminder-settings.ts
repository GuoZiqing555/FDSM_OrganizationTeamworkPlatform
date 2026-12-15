import {BadRequestException,ConflictException} from '@nestjs/common';
import {db,one} from './db';
import {Actor,audit,requireRole} from './security';

export const reminderKinds=['event_approaching','key_deadline','event_followup','push_deadline'] as const;
export type ReminderKind=typeof reminderKinds[number];
type Rules=Record<ReminderKind,boolean>;
const scope='00000000-0000-4000-8000-000000000003';

export async function reminderSettings(actor?:Actor){
 if(actor)requireRole(actor,'admin');
 return (await one<{rules:Rules;version:number}>('SELECT rules,version FROM reminder_settings WHERE id=1'))!;
}

export async function saveReminderSettings(actor:Actor,body:any){
 requireRole(actor,'admin');
 const rules=body?.rules;
 if(!rules||Object.keys(rules).length!==reminderKinds.length||reminderKinds.some(key=>typeof rules[key]!=='boolean'))
  throw new BadRequestException('活动提醒开关无效');
 return db.transaction(async tx=>{
  const previous=(await one<{rules:Rules;version:number}>('SELECT rules,version FROM reminder_settings WHERE id=1 FOR UPDATE',[],tx))!;
  if(previous.version!==body.version)throw new ConflictException('提醒设置已更新，请刷新后重试');
  const next={rules,version:previous.version+1};
  await tx.query('UPDATE reminder_settings SET rules=$1,version=$2 WHERE id=1',[JSON.stringify(rules),next.version]);
  const disabled=reminderKinds.filter(key=>previous.rules[key]&&!rules[key]);
  if(disabled.length)await tx.query(`UPDATE notification_channel_deliveries d SET state='skipped',result_code='rule_disabled',changed_at=now()
    FROM notifications n WHERE d.notification_id=n.id AND n.kind=ANY($1::text[]) AND d.state='pending'`,[disabled]);
  await audit(tx,actor,'update','reminder_settings',scope,previous,next);
  return next;
 });
}
