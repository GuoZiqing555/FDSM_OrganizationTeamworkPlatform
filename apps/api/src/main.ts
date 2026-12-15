import 'reflect-metadata';
import { startAssistantWorker } from './assistant-runs';
import { DocumentsController } from './documents-controller';
import { AssistantController } from './assistant-controller';
import { DatabaseErrors } from './database-errors';
import { type NestExpressApplication } from '@nestjs/platform-express';
import { Module, UnauthorizedException } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { type Response } from 'express';
import { config } from './config';
import { db } from './db';
import { anonymousActor } from './security';
import { bootstrapAdmin, resolveActor } from './accounts';
import { managedOrganization, requireInstanceAdministration } from './deployed-organization';
import { processOutbox, processScheduledNotifications } from './outbox';
import { processNotificationChannels } from './notification-channels';
import { refreshPhotoStates } from './media';
import { ensureFallback } from './assistance';
import { featureForRoute, requireFeature } from './feature-settings';
import { processFilePurges } from './recycle-management';
import { type AuthRequest } from './request-actor';
import { OrganizationController } from './organization-controller';
import { ShowcaseController } from './showcase-controller';
import { PeopleController } from './people-controller';
import { NotificationsController } from './notifications-controller';
import { AdministrationController } from './administration-controller';
import { ProjectsController } from './projects-controller';
import { TasksController } from './tasks-controller';
import { AssetsController } from './assets-controller';
import { ProposalsController } from './proposals-controller';
import { TemplatesController } from './templates-controller';

const businessControllers = [
  AssistantController,
  DocumentsController,
  OrganizationController,
  ShowcaseController,
  PeopleController,
  NotificationsController,
  AdministrationController,
  ProjectsController,
  TasksController,
  AssetsController,
  ProposalsController,
  TemplatesController,
];

@Module({ controllers:businessControllers }) class AppModule {}

async function main() {
  await db.init();
  await bootstrapAdmin();
  await ensureFallback();
  // The durable worker reclaims expired leases; a restart must not fail queued work.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bodyParser: true });
  app.useGlobalFilters(new DatabaseErrors(app.getHttpAdapter()));
  app.useBodyParser('json',{limit:'18mb'});
  app.useBodyParser('text',{type:['text/xml','application/xml'],limit:'64kb'});
  app.enableCors({ origin: config.webOrigin, credentials: true });
  app.use(async (req: AuthRequest, res: Response, next: (error?: any) => void) => {
    if (!/^\/api(?:\/|$)/i.test(req.path) || /^\/api\/(?:health|auth\/(?:login|activate)|internal\/deployment|wechat\/official\/wechat_subscription\/callback)\/?$/i.test(req.path)
        || (req.method==='GET' && /^\/api\/(?:features|organization\/(?:brand|logo|login-image|appearance)|public\/(?:projects|activity-links)\/[a-f0-9]{48})\/?$/i.test(req.path))) return next();
    const docRoute=/^\/api\/documents\/[0-9a-f-]{36}(?:\/(?:context|sync|leave|share|images|export\.xlsx|export\.docx|export-pdf|publication|results|results-sheet|permissions))?$/i.test(req.path);
    const assetRoute=/^\/api\/assets\/[0-9a-f-]{36}(?:\/(?:download|download-url|versions\/[0-9a-f-]{36}\/download|permissions))?$/i.test(req.path);
    const shared=/^\/api\/public\/(?:forms|documents|assets)\/[a-f0-9]{48}(?:\/download)?$/.test(req.path);
    const showcaseRoute=/^\/api\/public\/showcase\/[a-f0-9]{48}(?:\/preview\/[a-f0-9-]{36}\/[a-f0-9-]{36})?\/?$/i.test(req.path);
    try {
      const publicRuntime=req.method==='GET'&&req.path==='/api/organization/runtime';
      req.actor = !req.headers.authorization&&(docRoute||assetRoute||shared||showcaseRoute||publicRuntime||req.path==='/api/assets/upload')?anonymousActor():
        await resolveActor(req.headers.authorization).catch(error=>{
          if(showcaseRoute&&error instanceof UnauthorizedException)return anonymousActor();
          throw error;
        });
      if(/^\/api\/admin\/ai\/(?:settings|models)(?:\/|$)/i.test(req.path)
        ||(managedOrganization&&/^\/api\/admin\/(?:ai|audit|workdays)(?:\/|$)/i.test(req.path)))requireInstanceAdministration();
      const feature=featureForRoute(req.path);
      if(feature)requireFeature(feature);
      next();
    }
    catch (error: any) { res.status(error.status || 401).json({ message: error.message || '认证失败' }); }
  });
  await app.listen(config.port,config.host);
  if(process.send)process.once('disconnect',async()=>{
    try{await app.close();await db.close();}finally{process.exit(0);}
  });
  startAssistantWorker();
  app.getHttpServer().requestTimeout=0;
  console.log(`API ready: http://${config.host}:${config.port}`);
  await refreshPhotoStates().catch(error=>console.error('Photo reminder error',error));
  const photoTimer=setInterval(()=>refreshPhotoStates().catch(error=>console.error('Photo reminder error',error)),30000);photoTimer.unref();
  await processScheduledNotifications().catch(error=>console.error('Scheduled notification error',error));
  const notificationTimer=setInterval(()=>processScheduledNotifications().catch(error=>console.error('Scheduled notification error',error)),60000);notificationTimer.unref();
  const deliveryTimer=setInterval(()=>processNotificationChannels().catch(()=>console.error('Notification delivery queue unavailable')),5000);
  deliveryTimer.unref();
  const timer = setInterval(() => processOutbox().catch(error => console.error('Outbox worker error', error)), 1000);
  timer.unref();
  const purgeTimer=setInterval(()=>processFilePurges().catch(error=>console.error('File purge worker error',error)),1500);
  purgeTimer.unref();
}

main().catch(error => { console.error(error); process.exit(1); });
