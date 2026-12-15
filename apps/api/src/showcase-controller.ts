import { Body, Controller, Get, Header, Param, Patch, Post, Query, Req, Res } from '@nestjs/common';
import { type Request, type Response } from 'express';
import { createShowcase, draftShowcaseImage, previewShowcase, publicShowcase, publicShowcaseImage, showcaseEditor, showcaseList, showcaseOptions, updateShowcase } from './organization-showcase';
import { who } from './request-actor';

const sendShowcaseImage=(res:Response,image:Buffer)=>res.set({'Content-Type':'image/webp','Cache-Control':'no-store',
  'X-Content-Type-Options':'nosniff','Content-Disposition':'inline'}).send(image);

@Controller('api')
export class ShowcaseController {
  @Get('organization/showcase') showcases(@Req() req:Request){return showcaseList(who(req));}

  @Post('organization/showcase') addShowcase(@Req() req:Request,@Body() body:any){return createShowcase(who(req),body);}

  @Post('organization/showcase/preview') draftShowcase(@Req() req:Request,@Body() body:any){return previewShowcase(who(req),body);}

  @Get('organization/showcase/options') showcaseChoices(@Req() req:Request){return showcaseOptions(who(req));}

  @Get('organization/showcase/preview-images/:id') async draftShowcasePreview(@Req() req:Request,@Param('id') id:string,@Query('event_id') eventId:string|undefined,@Res() res:Response){
    return sendShowcaseImage(res,await draftShowcaseImage(who(req),id,eventId));
  }

  @Get('organization/showcase/:id') showcase(@Req() req:Request,@Param('id') id:string){return showcaseEditor(who(req),id);}

  @Patch('organization/showcase/:id') saveShowcase(@Req() req:Request,@Param('id') id:string,@Body() body:any){return updateShowcase(who(req),id,body);}

  @Header('Cache-Control','no-store')
  @Get('public/showcase/:token') showcasePublication(@Req() req:Request,@Param('token') token:string){return publicShowcase(token,who(req));}

  @Get('public/showcase/:token/preview/:eventId/:id') async showcasePreview(@Req() req:Request,@Param('token') token:string,@Param('eventId') eventId:string,@Param('id') id:string,@Res() res:Response){
    return sendShowcaseImage(res,await publicShowcaseImage(token,eventId,id,who(req)));
  }
}
