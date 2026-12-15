import {Body,Controller,Get,Param,Post,Req} from '@nestjs/common';
import type {Request} from 'express';
import type {Actor} from './security';
import {assistantSession} from './assistant-context';
import {assistantManual} from './assistant-manual';
import {assistantRun,assistantRuns,cancelAssistant,resumeAssistantProposal,startAssistant} from './assistant-runs';
import {editAssistantDraft} from './assistant-drafts';
import {prepareAi} from './sources';

const actor=(req:Request)=>(req as Request&{actor:Actor}).actor;

@Controller('api')
export class AssistantController{
 @Get('ai/session') session(@Req() req:Request){return assistantSession(actor(req));}
 @Get('ai/manual') help(){return {manual:assistantManual};}
 @Post('ai/prepare') prepare(@Req() req:Request,@Body() body:any){return prepareAi(actor(req),body);}
 @Get('ai/runs') runs(@Req() req:Request){return assistantRuns(actor(req));}
 @Post('ai/runs') start(@Req() req:Request,@Body() body:any){return startAssistant(actor(req),body);}
 @Get('ai/runs/:id') run(@Req() req:Request,@Param('id') id:string){return assistantRun(actor(req),id);}
 @Post('ai/runs/:id/cancel') cancel(@Req() req:Request,@Param('id') id:string){return cancelAssistant(actor(req),id);}
 @Post('ai/proposals/:id/resume') resume(@Req() req:Request,@Param('id') id:string){return resumeAssistantProposal(actor(req),id);}
 @Post('ai/proposals/:id/edit') edit(@Req() req:Request,@Param('id') id:string,@Body() body:any){return editAssistantDraft(actor(req),id,body);}
}
