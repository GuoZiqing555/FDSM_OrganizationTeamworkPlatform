import { Body, Controller, Get, Header, Param, Patch, Post, Query, Req, Res } from '@nestjs/common';
import { type Request, type Response } from 'express';
import { organizationLoginImage, organizationLogo, requireInstanceAdministration } from './deployed-organization';
import { activityShareLinkStatus, brokerRequest, internalDeployment, publicSharedProject } from './deployment-bridge';
import {organizationAppearance,saveAppearance,savePersonalAppearance,announcement,saveAnnouncement} from './organization-profile';
import { organizationLoginBrand, organizationRuntime } from './organization-runtime';
import { featureSettings } from './feature-settings';
import { who } from './request-actor';

@Controller('api')
export class OrganizationController {
  @Get('organization/brand') @Header('Cache-Control','private, no-cache')
  brand(){return organizationLoginBrand();}

  @Get('organization/appearance') appearance(){return organizationAppearance();}

  @Patch('organization/appearance') saveAppearance(@Req() req:Request,@Body() body:unknown){return saveAppearance(who(req),body);}

  @Patch('me/appearance') savePersonalAppearance(@Req() req:Request,@Body() body:unknown){return savePersonalAppearance(who(req),body);}

  @Get('organization/announcement') announcement(){return announcement();}

  @Patch('organization/announcement') publish(@Req() req:Request,@Body() body:unknown){return saveAnnouncement(who(req),body);}

  @Get('organization/runtime') async runtime(@Req() req:Request,@Res() res:Response){
    const snapshot=await organizationRuntime(who(req));
    const etag='"'+snapshot.revision+'"';
    res.set({'Cache-Control':'private, no-cache',Vary:'Authorization',ETag:etag});
    if(req.headers['if-none-match']===etag)return res.status(304).end();
    return res.json(snapshot);
  }

  @Get('organization/logo') logo(@Res() res:Response){return res.type('png').set('Cache-Control','private, no-cache').send(organizationLogo());}

  @Get('organization/login-image') async loginImage(@Req() req:Request,@Res() res:Response){
    const image=await organizationLoginImage();
    const cache=req.query.v===image.digest?'private, max-age=31536000, immutable':'private, no-cache';
    return res.type(image.mime).set({'Cache-Control':cache,ETag:'"'+image.digest+'"','X-Content-Type-Options':'nosniff'}).send(image.bytes);
  }

  @Post('organization/sharing') sharing(@Req() req:Request,@Body() body:any){return brokerRequest(who(req),body);}

  @Header('Cache-Control','no-store')
  @Get('public/projects/:code') publicProject(@Param('code') code:string,@Query('workspace') workspace:string){return publicSharedProject(code,workspace==='1');}

  @Get('public/activity-links/:code') activityLinkStatus(@Param('code') code:string){return activityShareLinkStatus(code);}

  @Post('internal/deployment') deployment(@Req() req:Request,@Body() body:any){return internalDeployment(req.headers['x-organization-bridge'],body);}

  @Get('features') features(){return featureSettings();}

  @Patch('admin/features') updateFeatures(){return requireInstanceAdministration();}
}
