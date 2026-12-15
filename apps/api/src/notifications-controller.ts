import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Req, Res, BadRequestException } from '@nestjs/common';
import { type Request, type Response } from 'express';
import { db, many } from './db';
import { personalTasks } from './work';
import { reminderSettings, saveReminderSettings } from './reminder-settings';
import {subscriptionEvent,subscriptionHandshake} from './wechat-notifications';
import {channelBinding,personalNotificationChannels,deliveryReport} from './notification-channels';
import { reminder } from './assistance';
import { featureSettings } from './feature-settings';
import { notificationCardReminders } from './task-card-activity';
import { who } from './request-actor';

@Controller('api')
export class NotificationsController {
  @Get('admin/reminders') reminders(@Req() req:Request){return reminderSettings(who(req));}

  @Patch('admin/reminders') updateReminders(@Req() req:Request,@Body() body:any){return saveReminderSettings(who(req),body);}

  @Get('admin/notification-deliveries') deliveries(@Req() req:Request){return deliveryReport(who(req));}

  @Get('me/notification-channels/:channel') binding(@Req() req:Request,@Param('channel') channel:string){
    return channelBinding(who(req),channel).status();
  }

  @Get('me/notification-channels') myChannels(@Req() req:Request){return personalNotificationChannels(who(req));}

  @Post('me/notification-channels/:channel/verification') channelVerification(@Req() req:Request,@Param('channel') channel:string,@Body() body:any){
    return channelBinding(who(req),channel).verify(body);
  }

  @Post('me/notification-channels/:channel/confirm') channelConfirm(@Req() req:Request,@Param('channel') channel:string,@Body() body:any){
    return channelBinding(who(req),channel).confirm(body?.code);
  }

  @Patch('me/notification-channels/:channel') channelToggle(@Req() req:Request,@Param('channel') channel:string,@Body() body:any){
    return channelBinding(who(req),channel).toggle(body?.enabled);
  }

  @Delete('me/notification-channels/:channel') channelUnbind(@Req() req:Request,@Param('channel') channel:string){
    return channelBinding(who(req),channel).remove();
  }

  @Get('wechat/official/wechat_subscription/callback') verifyWechat(@Query() query:any,@Res() res:Response){res.type('text/plain').send(subscriptionHandshake(query));}

  @Post('wechat/official/wechat_subscription/callback') async receiveWechat(@Query() query:any,@Body() body:unknown,@Res() res:Response){
    const result=await subscriptionEvent(query,body);
    res.status(200).type(result==='success'?'text/plain':'text/xml').send(result);
  }

  @Get('notifications') async notifications(@Req() req: Request, @Query('page') page = '0', @Query('include_tasks') includeTasks?:string) {
    const actor=who(req),{review}=featureSettings();
    const [rows,todos]=await Promise.all([
      many<any>(`SELECT n.id,n.kind,n.title,n.body,n.href,n.read_at,n.created_at,o.payload->>'id' AS card_reminder_id
        FROM notifications n LEFT JOIN outbox_events o ON o.id=n.source_event_id AND o.event_type='TaskCardReminder'
        WHERE n.recipient_id=$1 AND ($2::boolean OR n.kind NOT IN ('review_pending','review_result'))
        ORDER BY n.created_at DESC,n.id LIMIT 1000`,[actor.id,review]),
      includeTasks==='true'?personalTasks(actor):null,
    ]);
    const unread=rows.filter(row=>!row.read_at).length;
    const reminders=new Map((todos?await notificationCardReminders(actor,rows.map(row=>row.card_reminder_id).filter(Boolean)):[])
      .map(reminder=>[reminder.reminder_id,reminder]));
    const listedReminders=new Set<string>();
    const pathFor=(taskId:string)=>'/tasks/'+taskId;
    const taskContext=(task:any)=>[task.project_name,task.event_name].filter(Boolean).join(' · ');
    const items=rows.map(({card_reminder_id,...row})=>{
      const reminder=reminders.get(card_reminder_id);
      if(!reminder)return row;
      listedReminders.add(card_reminder_id);
      return {...row,title:reminder.title,body:reminder.reminder_body,context:[reminder.sender_name,taskContext(reminder)].filter(Boolean).join(' · '),
        reminder_id:card_reminder_id,reminder_handled_at:reminder.handled_at};
    });
    if(todos){
      const noticeTasks=new Set(rows.filter(row=>row.kind==='review_pending').map(row=>row.href));
      const reviewIds=new Set(todos.review.map(task=>task.id));
      for(const task of [...todos.review,...todos.handling]){
        if(task.reminder_id&&listedReminders.has(task.reminder_id))continue;
        const reviewTask=reviewIds.has(task.id)&&!task.reminder_id,href=pathFor(task.id);
        if(reviewTask&&(noticeTasks.has(href)||noticeTasks.has(`/events/${task.event_id}?task=${task.id}`)||noticeTasks.has(`/projects/${task.project_id}?task=${task.id}`)))continue;
        const deadline=task.deadline_spec?.effective_date||task.deadline_spec?.date?.value;
        items.push({id:task.reminder_id||task.id,kind:task.reminder_id?'reminder':reviewTask?'review_pending':'action_task',
          title:task.title,body:task.reminder_body||(deadline?`截止 ${deadline}`:null),
          context:[task.sender_name,taskContext(task)].filter(Boolean).join(' · '),href,read_at:null,notification:false,
          reminder_id:task.reminder_id,created_at:task.updated_at||task.created_at});
      }
      items.sort((a,b)=>new Date(b.created_at).getTime()-new Date(a.created_at).getTime());
    }
    const localDate=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'});
    const days=new Map<string,any[]>();
    for(const item of items){
      const day=localDate.format(new Date(item.created_at));
      const group=days.get(day);
      if(group)group.push(item);else days.set(day,[item]);
    }
    const pageNo=Math.min(Math.max(0,days.size-1),Math.max(0,Number.parseInt(String(page),10)||0)),selected=[...days.entries()][pageNo];
    return {items:selected?.[1]||[],page:pageNo,page_count:days.size,has_more:pageNo+1<days.size,unread_count:unread,day:selected?.[0]||null};
  }

  @Get('notifications/unread-count') async notificationUnread(@Req() req: Request) {
    const {review}=featureSettings();
    const row=await db.query<{count:string}>("SELECT COUNT(*)::text AS count FROM notifications WHERE recipient_id=$1 AND read_at IS NULL AND ($2::boolean OR kind NOT IN ('review_pending','review_result'))",[who(req).id,review]);
    return {count:Number(row.rows[0]?.count||0)};
  }

  @Patch('notifications/:id/read') async notificationRead(@Req() req: Request, @Param('id') id: string) {
    const result = await db.query('UPDATE notifications SET read_at=COALESCE(read_at,now()) WHERE id=$1 AND recipient_id=$2 RETURNING id,read_at', [id,who(req).id]);
    if (!result.rows.length) throw new BadRequestException('通知不存在');
    return result.rows[0];
  }

  @Patch('notifications/read-all') async notificationsReadAll(@Req() req: Request) {
    const {review}=featureSettings();
    const updated=await db.query("UPDATE notifications SET read_at=now() WHERE recipient_id=$1 AND read_at IS NULL AND ($2::boolean OR kind NOT IN ('review_pending','review_result')) RETURNING id",[who(req).id,review]);
    return {updated:updated.rows.length};
  }
}
