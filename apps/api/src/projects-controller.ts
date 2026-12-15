import { eventDeadlines, saveEventDeadlines } from './event-deadlines';
import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Req, Res } from '@nestjs/common';
import { type Request, type Response } from 'express';
import { db } from './db';
import { reorderEvents, saveEventAgenda, addAgenda, addStaffing, assignStaffing, calendar, createEvent, createWorkspaceProject, eventDetail, listProjects, projectDetail, softDelete, updateEvent, updateProject, workspaceActivities } from './work';
import { workReport } from './assistance';
import { assignmentCsv, exportProject } from './project-export';
import { projectTimeline, projectSummary } from './project-pages';
import { assignPendingActivities, pendingProjectActivities } from './project-assignment';
import { who } from './request-actor';

@Controller('api')
export class ProjectsController {

  @Get('projects/:id/assignments.csv') async assignments(@Req() req:Request,@Param('id') id:string,@Res() res:Response){res.type('text/csv').attachment('assignments.csv').send(await assignmentCsv(who(req),id));}

  @Get('projects/:id/archive.zip') async archive(@Req() req:Request,@Param('id') id:string,@Res() res:Response){const data=await exportProject(who(req),id);res.setHeader('Content-Disposition',`attachment; filename*=UTF-8''${encodeURIComponent(data.name)}`);res.type('application/zip').send(data.buffer);}

  @Get('reports/work') report(@Req() req:Request,@Query() query:any){return workReport(who(req),query);}

  @Get('projects') projects(@Req() req: Request,@Query('workbench') workbench?:string) { return listProjects(who(req),workbench==='1'); }

  @Get('workspace/activities') workspace(@Req() req:Request){return workspaceActivities(who(req));}

  @Get('workspace/pending-activities') pending(@Query('summary') summary?:string){return pendingProjectActivities(summary==='1');}

  @Post('workspace/pending-activities/assign') assignPending(@Req() req:Request,@Body() body:any){return assignPendingActivities(who(req),body);}

  @Post('projects') projectCreate(@Req() req: Request, @Body() body: any) { return createWorkspaceProject(who(req), body); }

  @Get('projects/:id') project(@Req() req: Request, @Param('id') id: string) { return projectDetail(who(req),id); }

  @Get('projects/:id/timeline') projectTimeline(@Req() req:Request,@Param('id') id:string){return projectTimeline(who(req),id);}

  @Get('projects/:id/summary') projectSummary(@Req() req:Request,@Param('id') id:string){return projectSummary(who(req),id);}

  @Patch('projects/:id') projectUpdate(@Req() req: Request, @Param('id') id: string, @Body() body: any) { return updateProject(who(req), id, body); }

  @Patch('projects/:id/events/order') eventOrder(@Req() req:Request,@Param('id') id:string,@Body() body:any){return reorderEvents(who(req),id,body);}

  @Post('projects/:id/events') eventCreate(@Req() req: Request, @Param('id') id: string, @Body() body: any) { return db.transaction(tx=>createEvent(who(req), { ...body, project_id: id },tx)); }

  @Get('events/:id') event(@Req() req: Request, @Param('id') id: string) { return eventDetail(who(req),id); }

  @Patch('events/:id') eventUpdate(@Req() req: Request, @Param('id') id: string, @Body() body: any) { return updateEvent(who(req), id, body); }

  @Patch('events/:id/agenda') agendaSave(@Req() req:Request,@Param('id') id:string,@Body() body:any){return saveEventAgenda(who(req),id,body);}

  @Get('events/:id/deadlines') eventDeadlineList(@Req() req:Request,@Param('id') id:string,@Query('redundancy') amount:string){return eventDeadlines(who(req),id,amount);}

  @Patch('events/:id/deadlines') eventDeadlineSave(@Req() req:Request,@Param('id') id:string,@Body() body:any){return saveEventDeadlines(who(req),id,body);}

  @Post('events/:id/agenda-items') agenda(@Req() req: Request, @Param('id') id: string, @Body() body: any) { return addAgenda(who(req), { ...body, event_id: id }); }

  @Post('events/:id/staffing-slots') staffing(@Req() req: Request, @Param('id') id: string, @Body() body: any) { return addStaffing(who(req), { ...body, event_id: id }); }

  @Post('staffing-slots/:id/assign') staffingAssign(@Req() req: Request, @Param('id') id: string, @Body() body: any) { return assignStaffing(who(req), id, body.account_id); }

  @Delete('project/:id') deleteProject(@Req() req:Request,@Param('id') id:string){return softDelete(who(req),'project',id);}

  @Delete('event/:id') deleteEvent(@Req() req:Request,@Param('id') id:string){return softDelete(who(req),'event',id);}

  @Get('calendar') getCalendar(@Req() req: Request) { return calendar(who(req)); }
}
