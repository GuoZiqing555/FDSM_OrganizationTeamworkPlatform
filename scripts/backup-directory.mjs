// Browser-only content store. A complete snapshot is published by closing
// snapshots/<id>/metadata.json last. A partial transfer has no visible snapshot.
const encode=text=>new TextEncoder().encode(text);
const hex=bytes=>Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('');
const random=n=>crypto.getRandomValues(new Uint8Array(n));
const digest=async data=>hex(await crypto.subtle.digest('SHA-256',data));
const missing=error=>error.name==='NotFoundError';
const meta='metadata.json',limit=64*1024*1024;
const validId=id=>typeof id==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id);
async function readJSON(dir){
  const file=await (await dir.getFileHandle(meta)).getFile();
  if(file.size>limit)throw new Error('备份清单过大');
  return JSON.parse(await file.text());
}
async function write(dir,name,content){
  const file=await dir.getFileHandle(name,{create:true});
  const output=await file.createWritable();
  try{await output.write(content);await output.close();}
  catch(error){await output.abort().catch(()=>{});throw error;}
  return file;
}
async function derive(password,salt){
  const seed=await crypto.subtle.importKey('raw',encode(password),'PBKDF2',false,['deriveKey']);
  return crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt:encode(salt),iterations:600000},
    seed,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
async function encrypt(key,id,data){
  const iv=random(12);
  const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:encode(id)},key,data);
  return new Blob([iv,cipher]);
}
async function decrypt(key,id,bytes){
  return crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(0,12),additionalData:encode(id)},key,bytes.slice(12));
}

export async function directoryInfo(parent,org,create=false){
  const name='org-os-'+org.id;
  if(parent.name!==name&&parent.name.startsWith('org-os-')&&validId(parent.name.slice(7)))
    throw new Error('所选目录属于其他组织，请选择上级目录或当前组织目录');
  let root;
  try{root=parent.name===name?parent:await parent.getDirectoryHandle(name,{create});}
  catch(error){if(missing(error))throw new Error('目录中没有当前组织的备份');throw error;}
  let info;
  try{info=await readJSON(root);}
  catch(error){
    if(!missing(error)||!create)throw new Error('缺少有效的目录元数据，请检查备份目录');
    for await(const _ of root.keys())throw new Error('备份子目录已有内容且缺少元数据，请另选目录');
    return {root};
  }
  if(info.format!=='org-os/repository'||info.version!==2||info.organization!==org.id||
    !/^[0-9a-f]{32}$/.test(info.salt)||!Array.isArray(info.check)||info.check.length!==44)
    throw new Error('备份目录格式错误或组织不匹配');
  return {root,info};
}

export async function unlockDirectory(parent,org,password,create){
  // Two tabs choosing the same empty folder must agree on one encryption salt.
  const open=()=>openDirectory(parent,org,password,create);
  return globalThis.navigator?.locks? navigator.locks.request('org-os/backup/'+org.id,open):open();
}

async function openDirectory(parent,org,password,create){
  const {root,info}=await directoryInfo(parent,org,create);
  if(!password||password.length<10)throw new Error('备份口令至少需要 10 个字符');
  const salt=info?.salt??hex(random(16)),key=await derive(password,salt);
  if(!info){
    const check=await encrypt(key,org.id,random(16));
    const current=await directoryInfo(parent,org,true);
    if(current.info)return openDirectory(parent,org,password,create);
    await write(root,meta,JSON.stringify({format:'org-os/repository',version:2,organization:org.id,
      name:org.name,createdAt:new Date().toISOString(),snapshots:'snapshots/<id>/metadata.json',
      blocks:'blocks/<hash前两位>/<hash>',algorithm:'PBKDF2-SHA256-600000/AES-256-GCM',
      salt,check:Array.from(new Uint8Array(await check.arrayBuffer()))},null,2));
  }else{
    try{await decrypt(key,org.id,new Uint8Array(info.check));}
    catch{throw new Error('备份口令不正确或目录元数据损坏');}
  }
  const blocks=await root.getDirectoryHandle('blocks',{create});
  async function bucket(block){
    if(!/^[0-9a-f]{64}$/.test(block.hash)||!Number.isInteger(block.size)||block.size<=0||block.size>4194304)
      throw new Error('数据块信息无效');
    return blocks.getDirectoryHandle(block.hash.slice(0,2),{create});
  }
  async function read(block){
    const dir=await bucket(block);
    const file=await (await dir.getFileHandle(block.hash)).getFile();
    if(file.size!==block.size+28)throw new Error('块长度不符');
    const bytes=await decrypt(key,block.hash,await file.arrayBuffer());
    if(await digest(bytes)!==block.hash)throw new Error('块校验失败');
    return bytes;
  }
  return {
    async reuse(block){
      try{await read(block);return true;}
      catch(error){
        if(missing(error)||error.name==='OperationError'||['块长度不符','块校验失败'].includes(error.message))return false;
        throw error;
      }
    },
    async save(block,data){
      if(data.byteLength!==block.size||await digest(data)!==block.hash)throw new Error('下载内容校验失败');
      await write(await bucket(block),block.hash,await encrypt(key,block.hash,data));
      await read(block);
    },
    async load(block){
      try{return await read(block);}
      catch{throw new Error('备份块缺失或损坏（'+block.hash.slice(0,12)+'），请检查目录是否完整');}
    },
    async publish(snapshot){
      const id=snapshot.manifest.id;
      if(!validId(id)||snapshot.manifest.organization!==org.id)throw new Error('快照与当前组织不匹配');
      const snapshots=await root.getDirectoryHandle('snapshots',{create:true});
      const folder=await snapshots.getDirectoryHandle(id,{create:true});
      await write(folder,meta,JSON.stringify(snapshot));
    },
  };
}

export async function listSnapshots(root,org,invalid=()=>{}){
  const results=[];
  let snapshots;
  try{snapshots=await root.getDirectoryHandle('snapshots');}
  catch(error){if(missing(error))return results;throw error;}
  for await(const [id,folder] of snapshots.entries()){
    if(folder.kind!=='directory'||!validId(id))continue;
    let value;
    try{value=await readJSON(folder);}catch(error){if(!missing(error))invalid(id);continue;}
    const m=value.manifest;
    if(m?.id!==id||m.organization!==org.id||m.format!=='org-os/snapshot'||m.version!==2||
      !Number.isFinite(Date.parse(m.createdAt))||!Array.isArray(m.files)||!Array.isArray(m.blocks))
      {invalid(id);continue;}
    results.push({id,createdAt:m.createdAt,size:m.size,count:m.files.length,load:()=>readJSON(folder)});
  }
  return results.sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt));
}
