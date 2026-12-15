import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { type Request } from 'express';
import { deleteOrganizationTemplate, importOrganizationTemplate, exportOrganizationTemplate, createOrganizationTemplate, editOrganizationTemplate, instantiateOrganizationTemplate, listOrganizationTemplates, organizationTemplateDetail, organizationTemplateTaskDetail, saveActivityAsTemplate } from './organization-templates';
import { who } from './request-actor';

@Controller('api')
export class TemplatesController {

  @Get('organization/templates') organizationTemplates(@Req() req:Request){return listOrganizationTemplates(who(req));}

  @Get('admin/templates/:id') organizationTemplate(@Req() req:Request,@Param('id') id:string){return organizationTemplateDetail(who(req),id);}

  @Get('admin/templates/:id/events/:eventId/tasks/:taskId') organizationTemplateTask(@Req() req:Request,@Param('id') id:string,@Param('eventId') eventId:string,@Param('taskId') taskId:string){return organizationTemplateTaskDetail(who(req),id,eventId,taskId);}

  @Post('admin/templates') newOrganizationTemplate(@Req() req:Request,@Body() body:any){return createOrganizationTemplate(who(req),body);}

  @Get('admin/templates/:id/export') exportTemplate(@Req() req:Request,@Param('id') id:string){return exportOrganizationTemplate(who(req),id);}

  @Post('admin/templates/import') importTemplate(@Req() req:Request,@Body() body:any){return importOrganizationTemplate(who(req),body);}

  @Delete('admin/templates/:id') deleteTemplate(@Req() req:Request,@Param('id') id:string,@Query('version') version:string){return deleteOrganizationTemplate(who(req),id,Number(version));}

  @Patch('admin/templates/:id') updateOrganizationTemplate(@Req() req:Request,@Param('id') id:string,@Body() body:any){return editOrganizationTemplate(who(req),id,body);}

  @Post('organization/templates/:id/instantiate') initializeOrganizationTemplate(@Req() req:Request,@Param('id') id:string,@Body() body:any){return instantiateOrganizationTemplate(who(req),id,body);}

  @Post('events/:id/template') activityAsTemplate(@Req() req:Request,@Param('id') id:string,@Body() body:any){return saveActivityAsTemplate(who(req),id,body);}


}
