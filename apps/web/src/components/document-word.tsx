'use client';
import {Region} from '@/components/region';
import {useEffect,useRef,useState} from 'react';
import * as Y from 'yjs';
import {EditorContent,useEditor} from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Collaboration from '@tiptap/extension-collaboration';
import Image from '@tiptap/extension-image';
import {TextStyle,Color} from '@tiptap/extension-text-style';
import {Bold,Italic,ImagePlus,Images} from 'lucide-react';
import {api,post} from '@/lib/api';
import {useSharedWorkspace} from '@/lib/shared-workspace';
import {encodeUpdate} from '@/lib/document-sync';

async function sharedImage(file:File){
 if(file.size>5*1024*1024)throw new Error('图片须小于 5 MB');
 const bitmap=await createImageBitmap(file);
 try{
  const canvas=document.createElement('canvas'),scale=Math.min(1,1280/Math.max(bitmap.width,bitmap.height));
  canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
  const context=canvas.getContext('2d');
  if(!context)throw new Error('无法读取图片');
  context.drawImage(bitmap,0,0,canvas.width,canvas.height);
  const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/webp',.75));
  if(!blob||blob.size>270000)throw new Error('图片细节过多，请缩小后插入');
  return encodeUpdate(new Uint8Array(await blob.arrayBuffer()));
 }finally{bitmap.close();}
}

export function DocumentWord({doc,id,editable,flush}:{doc:Y.Doc;id:string;editable:boolean;flush?:()=>Promise<void>}){
 const shared=useSharedWorkspace();
 const file=useRef<HTMLInputElement>(null),[error,setError]=useState(''),[library,setLibrary]=useState<any[]|null>(null),[search,setSearch]=useState(''),[busy,setBusy]=useState(false);
 const uploadRef=useRef<(files:File[])=>void>(()=>{});
 const editor=useEditor({immediatelyRender:false,editable,
  extensions:[StarterKit.configure({undoRedo:false,heading:{levels:[1,2]},link:false}),Collaboration.configure({document:doc}),Image.configure({allowBase64:true}),TextStyle,Color],
  editorProps:{attributes:{class:'doc-word-canvas'},handlePaste:(_view,event)=>{const files=[...(event.clipboardData?.files||[])].filter(f=>f.type.startsWith('image/'));if(!files.length)return false;event.preventDefault();uploadRef.current(files);return true;}},
 },[doc]);
 useEffect(()=>{editor?.setEditable(editable);},[editor,editable]);
 const insert=async(files:File[])=>{if(!editable||!editor||busy)return;setBusy(true);setError('');try{
  for(const f of files){
   let result;
   if(shared?.full)result=await shared.operation<{src:string}>({kind:'document_image',document_id:id,body:{data:await sharedImage(f)}});
   else{const form=new FormData();form.append('file',f);result=await post<{src:string}>('documents/'+id+'/images',form);}
   editor.chain().focus().setImage({src:result.src,alt:f.name}).run();
   if(shared?.full)await flush?.();
  }
 }catch(e:any){setError(e.message);}finally{setBusy(false);}};
 uploadRef.current=files=>void insert(files);
 const openLibrary=async()=>{setError('');try{const rows=shared?.full?await shared.operation<any[]>({kind:'media'}):await api<any[]>('media');setLibrary(rows.filter(r=>r.mime?.startsWith('image/')));}catch(e:any){setError(e.message);}};
 const useLibraryImage=async(row:any)=>{setBusy(true);try{
  const body={media_id:row.id};
  const result=shared?.full?await shared.operation<{src:string}>({kind:'document_image',document_id:id,body}):await post<{src:string}>('documents/'+id+'/images',body);
  editor?.chain().focus().setImage({src:result.src,alt:row.entry_name}).run();
  if(shared?.full)await flush?.();
  setLibrary(null);
 }catch(e:any){setError(e.message);}finally{setBusy(false);}};
 return <div className="doc-word-editor"><div className="doc-toolbar" role="toolbar" aria-label="文档排版">
  <Region name="document.editor.tools" items={{
   headings:<div className="doc-heading-buttons" role="group" aria-label="文字字号"><button className="doc-toolbar-wide" disabled={!editable||!editor} aria-pressed={editor?.isActive('heading',{level:1})||false} onClick={()=>editor?.chain().focus().setHeading({level:1}).run()}>大标题</button><button className="doc-toolbar-wide" disabled={!editable||!editor} aria-pressed={editor?.isActive('heading',{level:2})||false} onClick={()=>editor?.chain().focus().setHeading({level:2}).run()}>小标题</button><button className="doc-toolbar-wide" disabled={!editable||!editor} aria-pressed={editor?.isActive('paragraph')||false} onClick={()=>editor?.chain().focus().setParagraph().run()}>正文</button></div>,
   bold:<button title="加粗" disabled={!editable} onClick={()=>editor?.chain().focus().toggleBold().run()}><Bold size={16}/></button>,
   italic:<button title="斜体" disabled={!editable} onClick={()=>editor?.chain().focus().toggleItalic().run()}><Italic size={16}/></button>,
   color:<label className="doc-color" title="文字颜色"><input aria-label="文字颜色" type="color" disabled={!editable} onChange={e=>editor?.chain().focus().setColor(e.target.value).run()}/>色</label>,
   localImage:<button title="本地图片" disabled={!editable||busy} onClick={()=>file.current?.click()}><ImagePlus size={16}/></button>,
   imageLibrary:<button title="图片库" disabled={!editable||busy} onClick={()=>void openLibrary()}><Images size={16}/></button>,
  }}/><span className="doc-hint">{busy?'正在插入图片…':''}</span>
 </div><input ref={file} hidden multiple type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>{void insert([...(e.target.files||[])]);e.target.value='';}}/>
 {error&&<p className="error-box">{error}</p>}
 {library!==null&&<div className="doc-image-library"><div className="doc-library-heading"><input placeholder="搜索图片或项目" value={search} onChange={e=>setSearch(e.target.value)}/><button onClick={()=>setLibrary(null)}>关闭</button></div>{library.filter(r=>(r.entry_name+' '+r.project_name).includes(search)).map(row=><button disabled={busy} key={row.id} onClick={()=>void useLibraryImage(row)}>{row.entry_name}<small>{row.project_name}</small></button>)}{!library.length&&<p className="muted">图片库暂无图片，可从本地上传。</p>}</div>}
 <EditorContent editor={editor}/></div>;
}
