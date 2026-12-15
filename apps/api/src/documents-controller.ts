import {Body,Controller,Delete,Get,Param,Patch,Post,Query,Req,Res,UploadedFile,UseInterceptors} from '@nestjs/common';
import {limitedUpload} from './upload-options';
import type {Request,Response} from 'express';
import {Actor,audit} from './security';
import {db} from './db';
import * as docs from './online-documents';
const actor=(req:Request)=>(req as Request&{actor:Actor}).actor;
@Controller('api')
export class DocumentsController {
 @Get('documents') list(@Req() req:Request,@Query() query:any){return docs.documentList(actor(req),query);}
 @Post('events/:id/online-sheet') eventSheet(@Req() req:Request,@Param('id') id:string){return docs.eventOnlineSheet(actor(req),id);}
 @Post('documents') create(@Req() req:Request,@Body() body:any){return docs.createDocument(actor(req),body);}
 @Post('documents/parse-asset') parseAsset(@Req() req:Request,@Body() body:any){return docs.createParsedDocument(actor(req),body);}
 @Patch('documents/:id') rename(@Req() req:Request,@Param('id') id:string,@Body() body:any){return docs.renameDocument(actor(req),id,body);}
 @Get('documents/:id') detail(@Req() req:Request,@Param('id') id:string){return docs.documentDetail(actor(req),id);}
 @Get('documents/:id/context') context(@Req() req:Request,@Param('id') id:string){return docs.documentContext(actor(req),id);}
 @Post('documents/:id/sync') sync(@Req() req:Request,@Param('id') id:string,@Body() body:any){return docs.syncDocument(actor(req),id,body);}
 @Post('documents/:id/leave') leave(@Req() req:Request,@Param('id') id:string,@Body() body:any){return docs.leaveDocument(actor(req),id,body);}
 @Get('documents/:id/share') share(@Req() req:Request,@Param('id') id:string){return docs.shareDocument(actor(req),id);}
 @Get('documents/:id/permissions') permissions(@Req() req:Request,@Param('id') id:string){return docs.documentPermissions(actor(req),id);}
 @Patch('documents/:id/permissions') updatePermissions(@Req() req:Request,@Param('id') id:string,@Body() body:any){return docs.updateDocumentPermissions(actor(req),id,body);}
 @Post('documents/:id/publication') publish(@Req() req:Request,@Param('id') id:string,@Body() body:any){return docs.publishSurvey(actor(req),id,body);}
 @Get('documents/:id/results') results(@Req() req:Request,@Param('id') id:string,@Query() query:any){return docs.surveyResults(actor(req),id,query);}
 @Post('documents/:id/results-sheet') resultsSheet(@Req() req:Request,@Param('id') id:string){return docs.surveyResultSheet(actor(req),id);}
 @Post('documents/:id/editable-copy') editableCopy(@Req() req:Request,@Param('id') id:string){return docs.copyResultSheet(actor(req),id);}
 @Post('documents/:id/copy') copy(@Req() req:Request,@Param('id') id:string){return docs.copyDocument(actor(req),id);}
 @Delete('documents/:id') remove(@Req() req:Request,@Param('id') id:string){return docs.deleteDocument(actor(req),id);}
 @Post('documents/:id/restore') restore(@Req() req:Request,@Param('id') id:string){return docs.restoreDocument(actor(req),id);}
 @Post('documents/:id/images') @UseInterceptors(limitedUpload(5*1024*1024)) image(@Req() req:Request,@Param('id') id:string,@UploadedFile() file:Express.Multer.File,@Body() body:any){return docs.documentImage(actor(req),id,file,body.media_id);}
 @Get('documents/:id/export.xlsx') async sheet(@Req() req:Request,@Param('id') id:string,@Res() res:Response){const file=await docs.exportSheet(actor(req),id);res.setHeader('Content-Disposition',`attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`);res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(Buffer.from(file.buffer));}
 @Get('documents/:id/export.docx') async word(@Req() req:Request,@Param('id') id:string,@Res() res:Response){const file=await docs.exportWord(actor(req),id);res.setHeader('Content-Disposition',`attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`);res.type('application/vnd.openxmlformats-officedocument.wordprocessingml.document').send(file.buffer);}
 @Post('documents/:id/export-pdf') async pdf(@Req() req:Request,@Param('id') id:string){await docs.documentDetail(actor(req),id);await audit(db,actor(req),'export_pdf','online_document',id);return {ok:true};}
 @Get('public/forms/:token') form(@Req() req:Request,@Param('token') token:string){return docs.publicSurvey(actor(req),token);}
 @Post('public/forms/:token') answer(@Req() req:Request,@Param('token') token:string,@Body() body:any){return docs.answerSurvey(actor(req),token,body);}
 @Get('public/documents/:token') publicDocument(@Req() req:Request,@Param('token') token:string){return docs.publicDocument(actor(req),token);}
}
