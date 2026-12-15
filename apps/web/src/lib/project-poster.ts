
import {tenantFetch,tenantLocalStorage} from '@/lib/tenant-path';
import {semesterLabel} from '@/lib/semesters';

export async function mediaBlob(id:string){
 const res=await tenantFetch(`/api/media/${id}/download`,{headers:{Authorization:`Bearer ${tenantLocalStorage.getItem('org_token')||''}`}});
 if(!res.ok)throw new Error('图片读取失败，请稍后重试');
 return res.blob();
}

/** Render only saved project materials; no generated claims or external images. */
export async function downloadProjectPoster(data:any,photoBlob:(id:string)=>Promise<Blob>=mediaBlob){
 await document.fonts.ready;
 const photos=data.photos.slice(0,6);
 const images=await Promise.all(photos.map(async(p:any)=>{
   const url=URL.createObjectURL(await photoBlob(p.id));
   try{const img=new Image();img.src=url;await img.decode();return img;}finally{URL.revokeObjectURL(url);}
 }));
 const events=data.project.events.slice(0,8),publications=data.publications.filter((p:any)=>p.texts.length||p.files.length).slice(0,6);
 const photoHeight=images.length?Math.ceil(images.length/3)*260+80:0;
 const height=420+photoHeight+(events.length?100+events.length*82:0)+(publications.length?100+publications.length*100:0)+160;
 const canvas=document.createElement('canvas');canvas.width=1200;canvas.height=height;
 const ctx=canvas.getContext('2d');if(!ctx)throw new Error('当前浏览器无法生成海报');
 const font=(size:number,weight=400)=>{ctx.font=`${weight} ${size}px "Noto Sans SC", "Microsoft YaHei", sans-serif`;};
 const fit=(text:string,width:number)=>{let t=text.replace(/\s+/g,' ');if(ctx.measureText(t).width<=width)return t;while(t&&ctx.measureText(t+'…').width>width)t=t.slice(0,-1);return t+'…';};
 ctx.fillStyle='#f4f7fa';ctx.fillRect(0,0,1200,height);
 ctx.fillStyle='#37668d';ctx.fillRect(64,65,46,5);font(20,600);ctx.fillText('活动总结',130,76);
 font(64,700);ctx.fillStyle='#152f44';
 const chars=Array.from(data.project.name as string);let row='',y=185,lines=0;
 for(let i=0;i<chars.length;i++){if(ctx.measureText(row+chars[i]).width>1050){ctx.fillText(row,64,y);y+=80;row='';lines++;if(lines===2){row=fit(chars.slice(i).join(''),1050);break;}}row+=chars[i];}
 if(row)ctx.fillText(row,64,y);
 font(25);ctx.fillStyle='#8a969f';ctx.fillText(semesterLabel(data.project),64,y+56);
 font(21);ctx.fillStyle='#37668d';ctx.fillText(`${data.project.events.length} 场活动  /  ${data.photos.length} 份影像  /  ${data.publications.filter((p:any)=>p.texts.length||p.files.length).length} 份推送与通讯稿`,64,y+102);
 let top=Math.max(380,y+145);
 if(images.length){
  images.forEach((img:HTMLImageElement,i:number)=>{const x=64+(i%3)*362,ty=top+Math.floor(i/3)*260,w=346,h=218;const scale=Math.max(w/img.naturalWidth,h/img.naturalHeight),sw=w/scale,sh=h/scale;ctx.drawImage(img,(img.naturalWidth-sw)/2,(img.naturalHeight-sh)/2,sw,sh,x,ty,w,h);font(16);ctx.fillStyle='#778793';ctx.fillText(fit(photos[i].event_name||photos[i].entry_name,340),x,ty+244);});top+=Math.ceil(images.length/3)*260+45;
 }
 const heading=(text:string)=>{font(30,700);ctx.fillStyle='#18394e';ctx.fillText(text,64,top+35);top+=80;};
 if(events.length){heading('活动足迹');for(const event of events){ctx.fillStyle='#fff';ctx.fillRect(64,top,1072,67);ctx.fillStyle='#37668d';ctx.beginPath();ctx.arc(88,top+32,5,0,Math.PI*2);ctx.fill();font(23,600);ctx.fillStyle='#233f53';ctx.fillText(fit(event.canonical_name||'名称待定',720),110,top+42);font(19);ctx.fillStyle='#8a969f';ctx.fillText(event.time_spec?.date?.value||'日期待定',918,top+42);top+=82;}}
 if(publications.length){top+=25;heading('推送与通讯稿');for(const item of publications){font(25,600);ctx.fillStyle='#233f53';ctx.fillText(fit(item.title,1050),64,top+28);font(19);ctx.fillStyle='#7d8b95';ctx.fillText(fit(item.texts.map((t:any)=>t.text).join(' · ')||item.files.map((f:any)=>f.title).join(' · '),1050),64,top+64);top+=100;}}
 font(17);ctx.fillStyle='#8a969f';ctx.fillText(`精选活动记录 · ${new Date().toLocaleDateString('zh-CN')} 生成`,64,height-45);
 const blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(new Error('海报生成失败')),'image/png'));
 const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=`${data.project.name.replace(/[<>:"/\\|?*]/g,'_')}-活动总结.png`;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
}
