import { resumeAssistantProposal } from './assistant-runs';
import { Body, Controller, Get, Param, Post, Req, UploadedFile, UseInterceptors, BadRequestException } from '@nestjs/common';
import { type Request } from 'express';
import { limitedUpload } from './upload-options';
import { analyzeSource, createFileSource, createTextSource, sourceDetail } from './sources';
import { acceptAndExecute, batchReview, executeProposal, listProposals, proposalDetail, rebaseProposal, reviewItem } from './proposals';
import { who } from './request-actor';

@Controller('api')
export class ProposalsController {
  @Post('sources/text') textSource(@Req() req: Request, @Body() body: any) { return createTextSource(who(req), body); }

  @Post('sources/file') @UseInterceptors(limitedUpload(20 * 1024 * 1024))
  fileSource(@Req() req: Request, @UploadedFile() file: Express.Multer.File) { return createFileSource(who(req), file); }

  @Get('sources/:id') source(@Req() req: Request, @Param('id') id: string) { return sourceDetail(who(req),id); }

  @Post('sources/:id/analyze') sourceAnalyze(@Req() req: Request, @Param('id') id: string) { return analyzeSource(who(req), id); }

  @Get('proposals') proposals(@Req() req: Request) { return listProposals(who(req)); }

  @Get('proposals/:id') proposal(@Req() req: Request, @Param('id') id: string) { return proposalDetail(who(req),id); }

  @Post('proposals/items/:id/review') review(@Req() req: Request, @Param('id') id: string, @Body() body: any) {
    if (!['accepted','rejected','deferred'].includes(body.decision)) throw new BadRequestException('审核决定无效');
    return reviewItem(who(req), id, body.decision, body.modified_payload,body.expected_revision);
  }

  @Post('proposals/:id/batch-review') batch(@Req() req: Request, @Param('id') id: string, @Body() body: any) {
    if (!['accepted','rejected'].includes(body.decision) || !Array.isArray(body.item_ids)) throw new BadRequestException('参数无效');
    return batchReview(who(req), id, body.item_ids, body.decision,body.expected_revision);
  }

  @Post('proposals/:id/accept-execute') async acceptExecute(@Req() req: Request, @Param('id') id: string,@Body() body:any) {
    if(body.item_ids!==undefined&&!Array.isArray(body.item_ids))throw new BadRequestException('建议项列表无效');
    const result=await acceptAndExecute(who(req), id, Array.isArray(body.item_ids)?body.item_ids:undefined, String(req.headers['idempotency-key'] || ''),body.expected_revision);
    try{return {...result,continuation:await resumeAssistantProposal(who(req),id)};}
    catch{return {...result,continuation:{resumed:false,reason:'continuation_unavailable',message:'修改已执行，但后续处理未能启动，可以继续发送说明。'}};}
  }

  @Post('proposals/:id/execute') async execute(@Req() req: Request, @Param('id') id: string,@Body() body:any) {
    const result=await executeProposal(who(req), id, String(req.headers['idempotency-key'] || ''),body.expected_revision);
    try{return {...result,continuation:await resumeAssistantProposal(who(req),id)};}
    catch{return {...result,continuation:{resumed:false,reason:'continuation_unavailable',message:'修改已执行，但后续处理未能启动，可以继续发送说明。'}};}
  }

  @Post('proposals/:id/rebase') rebase(@Req() req: Request, @Param('id') id: string) { return rebaseProposal(who(req), id); }
}
