import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Req, Res, UploadedFile, UseInterceptors, BadRequestException } from '@nestjs/common';
import { type Request, type Response } from 'express';
import { softDelete } from './work';
import { assetDetail, assetPermissions, downloadUrl, streamAssetDownload, linkAsset, reviewAssetVersion, storeFile, suggestAssetLinks, updateAssetPermissions, publicAsset, publicAssetDownload } from './assets';
import { listAssets } from './asset-access';
import { limitedUpload, MAX_ASSET_BYTES } from './upload-options';
import { rm } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { classifyAsset } from './sources';
import { filePicker, mediaList, mediaFile, mediaThumbnail, removeMediaEntry, restoreMediaEntry } from './media';
import { assetLibrary } from './asset-library';
import { materialCollections } from './material-collections';
import { who } from './request-actor';

@Controller('api')
export class AssetsController {
  @Get('file-picker') filePicker(@Req() req:Request){return filePicker(who(req));}

  @Get('media') media(@Req() req:Request,@Query() query:any){return mediaList(who(req),query);}

  @Get('media/:id/download') async mediaDownload(@Req() req:Request,@Param('id') id:string,@Res() res:Response){const file=await mediaFile(who(req),id);res.type(file.mime);res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Content-Disposition',`attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`);res.send(file.buffer);}

  @Get('media/:id/thumbnail') async thumbnail(@Req() req:Request,@Param('id') id:string,@Query('width') width:string|undefined,@Res() res:Response){
    const image=await mediaThumbnail(who(req),id,width,req.headers['if-none-match']);
    res.set({'Cache-Control':'private, no-cache','ETag':image.etag,'X-Content-Type-Options':'nosniff'});
    return image.buffer?res.type('image/webp').send(image.buffer):res.status(304).end();
  }

  @Delete('media/:id') mediaRemove(@Req() req:Request,@Param('id') id:string){return removeMediaEntry(who(req),id);}

  @Post('media/:id/restore') mediaRestore(@Req() req:Request,@Param('id') id:string){return restoreMediaEntry(who(req),id);}

  @Delete('asset/:id') deleteAsset(@Req() req:Request,@Param('id') id:string){return softDelete(who(req),'asset',id);}

  @Post('assets/upload') @UseInterceptors(limitedUpload(MAX_ASSET_BYTES,true))
  async uploadAsset(@Req() req: Request, @UploadedFile() file: Express.Multer.File, @Body() body: any) { try { return await storeFile(who(req), file, body?.asset_id,undefined,body?.expected_version_id); } finally { if(file?.path)await rm(file.path,{force:true}); } }

  @Get('assets') assets(@Req() req: Request) { return listAssets(who(req)); }

  @Get('asset-library') library(@Req() req:Request,@Query() query:any){return assetLibrary(who(req),query);}

  @Get('material-collections') collections(@Req() req:Request,@Query() query:any){return materialCollections(who(req),query);}

  @Get('assets/:id') asset(@Req() req: Request, @Param('id') id: string) { return assetDetail(who(req),id); }

  @Get('assets/:id/permissions') assetPermissions(@Req() req:Request,@Param('id') id:string){return assetPermissions(who(req),id);}

  @Patch('assets/:id/permissions') updateAssetPermissions(@Req() req:Request,@Param('id') id:string,@Body() body:any){return updateAssetPermissions(who(req),id,body);}

  @Get('assets/:id/download') async download(@Req() req: Request, @Res() res: Response, @Param('id') id: string) {
    const data = await streamAssetDownload(id, who(req));
    res.setHeader('Content-Type', data.mime);
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(data.name)}`);
    res.setHeader('Content-Length',String(data.size));
    await pipeline(data.stream,res);
  }

  @Get('assets/:id/download-url') getDownloadUrl(@Req() req: Request, @Param('id') id: string) { return downloadUrl(id, who(req)); }

  @Get('assets/:id/versions/:versionId/download') async versionDownload(@Req() req:Request,@Res() res:Response,@Param('id') id:string,@Param('versionId') versionId:string){
    const data=await streamAssetDownload(id,who(req),versionId);
    res.setHeader('Content-Type',data.mime);res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Content-Disposition',`attachment; filename*=UTF-8''${encodeURIComponent(data.name)}`);res.setHeader('Content-Length',String(data.size));await pipeline(data.stream,res);
  }

  @Get('public/assets/:token') publicAssetInfo(@Req() req:Request,@Param('token') token:string){return publicAsset(who(req),token);}

  @Get('public/assets/:token/download') async publicAsset(@Req() req:Request,@Param('token') token:string,@Res() res:Response){const data=await publicAssetDownload(who(req),token);res.setHeader('Content-Type',data.mime);res.setHeader('Content-Disposition',`attachment; filename*=UTF-8''${encodeURIComponent(data.name)}`);res.setHeader('Content-Length',String(data.size));await pipeline(data.stream,res);}

  @Get('assets/:id/suggestions') assetSuggestions(@Req() req: Request, @Param('id') id: string) { return suggestAssetLinks(who(req),id); }

  @Post('assets/:id/classify') assetClassify(@Req() req: Request, @Param('id') id: string) { return classifyAsset(who(req), id); }

  @Post('assets/:id/versions/:versionId/review') versionReview(@Req() req: Request, @Param('id') id: string,
    @Param('versionId') versionId: string, @Body() body: any) {
    return reviewAssetVersion(who(req), id, versionId, body.decision, body.comment);
  }

  @Post('assets/:id/relations') assetLink(@Req() req: Request, @Param('id') id: string, @Body() body: any) {
    if (!['project','event','task'].includes(body.type)) throw new BadRequestException('关联类型无效');
    return linkAsset(who(req), id, body.type, body.target_id);
  }
}
