import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import path from 'node:path';
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client, paginateListObjectsV2 } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { config } from './config';

let s3: S3Client | null = null;
function client() {
  if (!s3) s3 = new S3Client({
    region: config.s3Region,
    endpoint: config.s3Endpoint || undefined,
    forcePathStyle: Boolean(config.s3Endpoint),
    credentials: config.s3AccessKey && config.s3SecretKey
      ? { accessKeyId:config.s3AccessKey, secretAccessKey:config.s3SecretKey } : undefined,
  });
  return s3;
}

export async function saveObjectFromQuarantine(quarantinePath: string, key: string, mime: string) {
  if (config.s3Bucket) {
    const size = (await fs.stat(quarantinePath)).size;
    await client().send(new PutObjectCommand({ Bucket:config.s3Bucket, Key:key, Body:createReadStream(quarantinePath), ContentLength:size, ContentType:mime }));
    await fs.rm(quarantinePath, { force:true });
  } else {
    const dir = path.join(config.dataDir,'objects');
    await fs.mkdir(dir,{recursive:true});
    await fs.rename(quarantinePath,path.join(dir,key));
  }
}

export async function readObject(key: string): Promise<Buffer> {
  if (!config.s3Bucket) return fs.readFile(path.join(config.dataDir,'objects',key));
  const result = await client().send(new GetObjectCommand({ Bucket:config.s3Bucket, Key:key }));
  if (!result.Body) throw new Error('Object response is empty');
  return Buffer.from(await result.Body.transformToByteArray());
}

export async function readObjectPart(key:string,offset:number,length:number){
 if(config.s3Bucket){
  const result=await client().send(new GetObjectCommand({Bucket:config.s3Bucket,Key:key,Range:`bytes=${offset}-${offset+length-1}`}));
  if(!result.Body)throw new Error('Object response is empty');
  return Buffer.from(await result.Body.transformToByteArray());
 }
 const handle=await fs.open(path.join(config.dataDir,'objects',key),'r');
 try{const buffer=Buffer.alloc(length);const {bytesRead}=await handle.read(buffer,0,length,offset);return buffer.subarray(0,bytesRead);}
 finally{await handle.close();}
}

export async function openObject(key: string): Promise<Readable> {
  if (!config.s3Bucket) return createReadStream(path.join(config.dataDir,'objects',key));
  const result = await client().send(new GetObjectCommand({Bucket:config.s3Bucket,Key:key}));
  if (!result.Body) throw new Error('Object response is empty');
  return result.Body as Readable;
}

export async function removeObject(key: string) {
  if (config.s3Bucket) await client().send(new DeleteObjectCommand({ Bucket:config.s3Bucket, Key:key }));
  else await fs.rm(path.join(config.dataDir,'objects',key),{force:true});
}

export async function signedDownloadUrl(key: string) {
  if (!config.s3Bucket) return null;
  return getSignedUrl(client(), new GetObjectCommand({ Bucket:config.s3Bucket, Key:key }), { expiresIn:60 });
}

export async function storedObjectSize(key:string) {
  if (!config.s3Bucket) return (await fs.stat(path.join(config.dataDir,'objects',key))).size;
  return (await client().send(new HeadObjectCommand({Bucket:config.s3Bucket,Key:key}))).ContentLength ?? 0;
}

/** Measure actual stored objects once, including old versions and extracted gallery images. */
export async function storedObjectSizes(registered: Set<string>) {
 const sizes=new Map<string,number>();
 if(config.s3Bucket){
  // A bucket may be shared. Count only this application's registered keys.
  for await(const page of paginateListObjectsV2({client:client()},{Bucket:config.s3Bucket})){
   for(const file of page.Contents||[])if(file.Key&&registered.has(file.Key))sizes.set(file.Key,file.Size||0);
  }
  return sizes;
 }
 const dir=path.join(config.dataDir,'objects');
 const entries=await fs.readdir(dir,{withFileTypes:true}).catch(error=>{if(error.code==='ENOENT')return [];throw error;});
 const files=entries.filter(entry=>entry.isFile());
 for(let offset=0;offset<files.length;offset+=64)await Promise.all(files.slice(offset,offset+64).map(async entry=>{
  const size=await fs.stat(path.join(dir,entry.name)).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
  if(size)sizes.set(entry.name,size.size);
 }));
 return sizes;
}
