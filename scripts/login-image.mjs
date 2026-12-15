import {createHash} from 'node:crypto';
import sharp from 'sharp';

// Shared by uploads and existing organizations when their runtime settings are published.
export async function loginJpeg(source){
  const bytes=await sharp(source,{limitInputPixels:40_000_000,failOn:'error'})
    .rotate().resize({width:2400,height:2400,fit:'inside',withoutEnlargement:true})
    .flatten({background:'#ffffff'}).jpeg({quality:84,mozjpeg:true}).toBuffer();
  return {bytes,mime:'image/jpeg',digest:createHash('sha256').update(bytes).digest('hex')};
}
