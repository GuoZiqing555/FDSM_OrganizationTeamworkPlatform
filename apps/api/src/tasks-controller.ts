import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Req, UploadedFile, UseInterceptors } from '@nestjs/common';
import { type Request } from 'express';
import { db, many } from './db';
import { requireRole } from './security';
import { createTask, listTasks, softDelete, taskDetail, transitionTask, updateTask, personalTasks } from './work';
import { uploadTaskAsset } from './assets';
import { limitedUpload, MAX_ASSET_BYTES } from './upload-options';
import { rm } from 'node:fs/promises';
import {availableTaskPresets} from './task-catalog';
import { reminder } from './assistance';
import { taskReviews, submitTaskReview, actOnTaskReview, withdrawTaskReview, reviewBoard } from './task-review';
import { featureSettings } from './feature-settings';
import { addCardMessage, cardMessages, cardReminders, handleCardReminder, sendCardReminder } from './task-card-activity';
import { who } from './request-actor';

@Controller('api')
export class TasksController {
  @Post('tasks/:id/remind') remind(@Req() req:Request,@Param('id') id:string,@Body() body:any){return reminder(who(req),id,body.component_id);}

  @Get('tasks') tasks(@Req() req: Request) { return listTasks(who(req)); }

  @Get('my-tasks') myTasks(@Req() req:Request){return personalTasks(who(req));}

  @Get('tasks/:id') task(@Req() req: Request, @Param('id') id: string) { return taskDetail(who(req),id); }

  @Get('tasks/:id/card-messages') cardMessages(@Req() req:Request,@Param('id') id:string,@Query('before') before?:string,@Query('component_id') componentId?:string){return cardMessages(who(req),id,before,componentId);}

  @Post('tasks/:id/card-messages') addCardMessage(@Req() req:Request,@Param('id') id:string,@Body() body:any){return addCardMessage(who(req),id,body);}

  @Get('tasks/:id/card-reminders') cardReminders(@Req() req:Request,@Param('id') id:string){return cardReminders(who(req),id);}

  @Post('tasks/:id/card-reminders') sendCardReminder(@Req() req:Request,@Param('id') id:string,@Body() body:any){return sendCardReminder(who(req),id,body);}

  @Patch('task-card-reminders/:id/handle') handleCardReminder(@Req() req:Request,@Param('id') id:string){return handleCardReminder(who(req),id);}

  @Get('tasks/:id/reviews') taskReviews(@Req() req:Request,@Param('id') id:string){return taskReviews(who(req),id);}

  @Get('review-board') reviewBoard(@Req() req:Request,@Query() query:any){return reviewBoard(who(req),query);}

  @Post('tasks/:id/reviews') submitReview(@Req() req:Request,@Param('id') id:string,@Body() body:any){return submitTaskReview(who(req),id,body);}

  @Post('tasks/:id/reviews/:roundId/actions') taskReviewAction(@Req() req:Request,@Param('id') id:string,@Param('roundId') roundId:string,@Body() body:any){return actOnTaskReview(who(req),id,roundId,body);}

  @Post('tasks/:id/reviews/:roundId/withdraw') withdrawReview(@Req() req:Request,@Param('id') id:string,@Param('roundId') roundId:string){return withdrawTaskReview(who(req),id,roundId);}

  @Post('tasks/:id/assets') @UseInterceptors(limitedUpload(MAX_ASSET_BYTES,true))
  async taskAsset(@Req() req: Request, @Param('id') id: string, @UploadedFile() file: Express.Multer.File,@Body() body:any) { try { return await uploadTaskAsset(who(req),id,file,body.component_id); } finally { if(file?.path)await rm(file.path,{force:true}); } }

  @Patch('tasks/:id') taskUpdate(@Req() req: Request, @Param('id') id: string, @Body() body: any) { return updateTask(who(req), id, body); }

  @Get('task-templates') async taskTemplates() {
    const {documents}=featureSettings();
    return availableTaskPresets(documents);
  }

  @Get('task-tags') taskTags(@Req() req:Request) { requireRole(who(req),'admin','manager','teacher'); return many("SELECT name AS key,name FROM tags WHERE archived_at IS NULL ORDER BY name"); }

  @Post('tasks') taskCreate(@Req() req: Request, @Body() body: any) { return db.transaction(tx=>createTask(who(req), body,tx)); }

  @Post('tasks/:id/transitions') taskTransition(@Req() req: Request, @Param('id') id: string, @Body() body: any) { return transitionTask(who(req), id, body); }

  @Delete('task/:id') deleteTask(@Req() req:Request,@Param('id') id:string){return softDelete(who(req),'task',id);}
}
