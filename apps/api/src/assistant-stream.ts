import {APIConnectionError} from 'openai';
/** Extract only an explicitly public, complete JSON string. Never expose raw JSON or reasoning deltas. */
export function publicUpdatePrefix(text:string):string|null{
 const match=text.match(/^\s*\{\s*"public_update"\s*:\s*("(?:[^"\\]|\\.)*")/);
 if(!match)return null;try{return String(JSON.parse(match[1])).trim().slice(0,700)||null;}catch{return null;}
}
export function responseText(response:any){return response.output_text??(response.output||[]).filter((o:any)=>o.type==='message').flatMap((o:any)=>o.content||[]).filter((c:any)=>c.type==='output_text').map((c:any)=>c.text).join('');}
export async function consumePlannerStream(events:AsyncIterable<any>,update:(text:string)=>Promise<void>,onData?:()=>Promise<void>){
 let prefix='',reported=false,final:any;
 for await(const event of events){
  await onData?.();
  if(event.type==='response.output_text.delta'&&!reported&&prefix.length<16000){prefix+=String(event.delta||'');const text=publicUpdatePrefix(prefix);if(text){await update(text);reported=true;}}
  if(event.type==='response.completed'){final=event.response;break;}
  if(event.type==='response.failed'||event.type==='error'){const code=event.response?.error?.code||event.code;throw Object.assign(new Error('模型流式返回失败'),{status:code==='server_error'?503:400,code});}
  if(event.type==='response.incomplete')throw Object.assign(new Error('模型输出未完成'),{status:400,code:'max_output_tokens'});
 }
 if(!final)throw new APIConnectionError({message:'模型连接在完整方案返回前中断'});
 return {...final,output_text:responseText(final)};
}
