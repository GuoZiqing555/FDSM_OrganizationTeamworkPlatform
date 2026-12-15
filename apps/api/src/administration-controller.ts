import { Body, Controller, Get, Param, Patch, Post, Query, Req, BadRequestException } from '@nestjs/common';
import { type Request } from 'express';
import { config } from './config';
import { many } from './db';
import { audit, requireRole } from './security';
import { activateAdministrator, restoreAccount, login } from './accounts';
import { requireInstanceAdministration } from './deployed-organization';
import { restore } from './work';
import { recordForegroundActivity, storageOverview, systemUsage, uploadPolicy } from './storage-management';
import { restoreMediaEntry } from './media';
import { restoreDocument } from './online-documents';
import { publicAISettings, saveAISettings, aiModels, aiUsage } from './ai-provider';
import { listWorkdays, setWorkday } from './assistance';
import { changeRecycleEntries, recycleEntries } from './recycle-management';
import { assistantAudit } from './assistant-context';
import { who } from './request-actor';
import { organizationRuntime } from './organization-runtime';

const allowedType = (type: string): type is 'project' | 'event' | 'task' | 'asset' => ['project','event','task','asset'].includes(type);
@Controller('api')
export class AdministrationController {
  @Get('admin/ai/settings') aiSettings(@Req() req:Request){return publicAISettings(who(req));}

  @Patch('admin/ai/settings') aiSettingsSave(@Req() req:Request,@Body() body:any){return saveAISettings(who(req),body);}

  @Get('admin/ai/models') aiModels(@Req() req:Request){return aiModels(who(req));}

  @Post('admin/ai/models') aiModelsDraft(@Req() req:Request,@Body() body:any){return aiModels(who(req),body);}

  @Get('admin/ai/usage') aiUsage(@Req() req:Request,@Query() query:any){return aiUsage(who(req),query);}

  @Get('admin/ai/audit') aiAudit(@Req() req:Request,@Query('run_id') runId?:string){return assistantAudit(who(req),runId);}

  @Get('health') health() { return { status: 'ok', database: config.databaseUrl ? 'postgres' : 'embedded-postgres',startup_id:process.env.ORG_STARTUP_ID }; }

  @Post('auth/login') async login(@Body() body: any) {
    const result=await login(body.username, body.password);
    if(body.include_runtime!==true)return result;
    const runtime=await organizationRuntime({...result.actor,login_session:result.conversation_id});
    return {...result,runtime};
  }

  @Post('auth/activate') activate(@Body() body:any){return activateAdministrator(body);}

  @Get('admin/storage') storageReport(@Req() req:Request,@Query('refresh') refresh?:string){return storageOverview(who(req),refresh==='true');}

  @Get('admin/storage/system') systemStorage(@Req() req:Request){return systemUsage(who(req));}

  @Post('activity/foreground') foreground(@Req() req:Request){return recordForegroundActivity(who(req));}

  @Get('admin/storage/policy') uploadLimit(@Req() req:Request){requireRole(who(req),'admin');return uploadPolicy();}

  @Patch('admin/storage') storageLimit(){return requireInstanceAdministration();}

  @Get('admin/workdays') workdays(@Req() req:Request){requireRole(who(req),'admin');return listWorkdays();}

  @Post('admin/workdays') workday(@Req() req:Request,@Body() body:any){return setWorkday(who(req),body);}

  @Get('admin/recycle-bin') bin(@Req() req: Request,@Query() query:any) { requireRole(who(req), 'admin'); return recycleEntries(query); }

  @Post('admin/recycle-bin/actions') binActions(@Req() req:Request,@Body() body:any){return changeRecycleEntries(who(req),body);}

  @Post('admin/restore/:type/:id') adminRestore(@Req() req: Request, @Param('type') type: string, @Param('id') id: string) {
    requireRole(who(req),'admin');
    if(type==='document')return restoreDocument(who(req),id);
    if(type==='media')return restoreMediaEntry(who(req),id);
    if(type==='account')return restoreAccount(who(req),id);
    if (!allowedType(type)) throw new BadRequestException('对象类型无效');
    return restore(who(req), type, id);
  }

  @Get('admin/audit') async audit(@Req() req: Request,@Query() query:any) {
    requireRole(who(req), 'admin');
    const limit=Math.min(200,Math.max(1,Math.floor(Number(query.limit)||200))),offset=Math.max(0,Math.floor(Number(query.offset)||0));
    if(!Number.isSafeInteger(offset))throw new BadRequestException('分页参数无效');
    const fields=query.limit===undefined?'*':'id,action,entity_type,entity_id,actor_id,created_at';
    return many(`SELECT ${fields} FROM audit_logs ORDER BY created_at DESC,id DESC LIMIT $1 OFFSET $2`,[limit,offset]);
  }
}
