import { diskStorage } from 'multer';
import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { config } from './config';
import {CallHandler,ExecutionContext,Injectable,NestInterceptor,PayloadTooLargeException,mixin} from '@nestjs/common';
import {FileInterceptor} from '@nestjs/platform-express';
import {uploadPolicy} from './storage-management';

export const MAX_ASSET_BYTES = 2 * 1024 * 1024 * 1024;
const assetUploadOptions = {
  limits: { fileSize: MAX_ASSET_BYTES, files: 1 },
  storage: diskStorage({
    destination(_req, _file, callback) {
      const dir = path.join(config.dataDir, 'incoming');
      mkdir(dir, { recursive: true }).then(() => callback(null, dir)).catch(error => callback(error, dir));
    },
    filename(_req, _file, callback) { callback(null, randomUUID()); },
  }),
};

export function limitedUpload(ceiling=MAX_ASSET_BYTES,disk=false){
 @Injectable()
 class LimitUpload implements NestInterceptor {
  async intercept(context:ExecutionContext,next:CallHandler){
   const {max_upload_bytes}=await uploadPolicy();
   const limit=Math.min(ceiling,max_upload_bytes);
   const Interceptor=FileInterceptor('file',{
    ...(disk?assetUploadOptions:{}),
    // Busboy reports a limit event when the exact threshold is reached.
    limits:{files:1,fileSize:limit+1},
   });
   const req=context.switchToHttp().getRequest<{file?:Express.Multer.File}>();
   try{
    return await new Interceptor().intercept(context,{handle:()=>{
     if(req.file&&req.file.size>limit)throw new PayloadTooLargeException();
     return next.handle();
    }});
   }
   catch(error){
    if(error instanceof PayloadTooLargeException){
     if(req.file?.path)await rm(req.file.path,{force:true});
     throw new PayloadTooLargeException(`单个文件不能超过 ${limit/1024**2} MiB`);
    }
    throw error;
   }
  }
 }
 return mixin(LimitUpload);
}
