export type ColorSample={hue:number;weight:number};

export function readPosterColors(image:HTMLImageElement):ColorSample[]{
 if(!image.naturalWidth||!image.naturalHeight)return [];
 const canvas=document.createElement('canvas');
 canvas.width=canvas.height=40;
 const ctx=canvas.getContext('2d',{willReadFrequently:true});
 if(!ctx)return [];
 try{
  ctx.drawImage(image,0,0,40,40);
  const {data}=ctx.getImageData(0,0,40,40);
  const points:ColorSample[]=[];
  for(let index=0;index<data.length;index+=4){
   const [r,g,b]=[data[index]/255,data[index+1]/255,data[index+2]/255];
   const high=Math.max(r,g,b),low=Math.min(r,g,b),chroma=high-low;
   const light=(high+low)/2;
   if(data[index+3]<192||chroma<.13||light<.14||light>.9)continue;
   const hue=60*(high===r?(g-b)/chroma:high===g?2+(b-r)/chroma:4+(r-g)/chroma);
   points.push({hue:(hue+360)%360,weight:chroma});
  }
  return points;
 }catch{return [];}
}

export function posterPalette(logo:ColorSample[]=[],cover:ColorSample[]=[]){
 // Adjacent hue bins form clusters, with each image weighted independently.
 const groups=Array.from({length:24},()=>0);
 for(const [samples,share] of [[logo,1.35],[cover,1]] as const){
  const total=samples.reduce((sum,point)=>sum+point.weight,0);
  if(!total)continue;
  for(const {hue,weight} of samples)groups[Math.round(hue/15)%24]+=share*weight/total;
 }
 const ranked=groups.map((weight,index)=>({index,weight:weight+.45*(groups[(index+23)%24]+groups[(index+1)%24])}))
  .sort((a,b)=>b.weight-a.weight);
 const base=ranked[0].weight?ranked[0].index*15:205;
 const accent=ranked.find(entry=>{
  const difference=Math.abs(entry.index*15-base);
  return Math.min(difference,360-difference)>=42&&entry.weight>=ranked[0].weight*.23;
 });
 const second=accent?accent.index*15:(base+29)%360;
 return {
  '--poster-ink':`hsl(${base} 37% 16%)`,
  '--poster-accent':`hsl(${base} 55% 30%)`,
  '--poster-quiet':`hsl(${base} 24% 38%)`,
  '--poster-paper':`hsl(${base} 23% 97%)`,
  '--poster-sheet':`hsl(${base} 25% 91%)`,
  '--poster-tint':`hsl(${second} 30% 91%)`,
  '--poster-cover-start':`hsl(${base} 43% 15%)`,
  '--poster-cover-end':`hsl(${second} 40% 24%)`,
 };
}
