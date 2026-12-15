import {directoryInfo,listSnapshots,unlockDirectory} from './backup-directory.mjs';

const active=new Map();
const restoreAfterStop=new Set();
const bytes=n=>n>=1024**3?(n/1024**3).toFixed(2)+' GB':n>=1024**2?(n/1024**2).toFixed(1)+' MB':n>=1024?Math.round(n/1024)+' KB':n+' B';
const date=iso=>new Date(iso).toLocaleString('zh-CN',{hour12:false});
const cancelled=new Error('传输已取消');
window.addEventListener('beforeunload',event=>{
  if(active.size){event.preventDefault();event.returnValue=true;}
});

// Pause at the next verified block boundary. A retry always addresses the same
// chunk, even if the previous upload response was lost.
export function transferControl(update){
  const controller=new AbortController();
  let stopped=false,paused=false,resume;
  return {
    signal:controller.signal,
    get paused(){return paused;},
    pause(value,reason=''){
      paused=value;
      update(value,reason);
      if(!paused)resume?.();
    },
    cancel(){stopped=true;controller.abort();resume?.();},
    async gate(){
      while(paused&&!stopped)await new Promise(resolve=>{resume=resolve;});
      if(stopped)throw cancelled;
    },
    async retry(fn){
      for(;;){
        await this.gate();
        try{return await fn();}
        catch(error){
          if(stopped)throw cancelled;
          if(error.status&&error.status<500)throw error;
          this.pause(true,error.message);
        }
      }
    },
  };
}

export function backupPanel(org,detail,error,ui){
  const {node,button,group,token,activation,lifecycle,render}=ui;
  const base='organizations/'+org.id,path='/api/'+base+'/transfers/';
  const text=value=>node('p',{class:'muted'},value);
  const field=(label,control)=>node('label',{},label,control);
  const pw=placeholder=>node('input',{type:'password',autocomplete:'off',placeholder,maxlength:256});
  const report=e=>{if(e.name!=='AbortError')error.textContent=e.message;};
  const previous=active.get(org.id);
  if(previous){detail.append(previous);return;}
  const panel=group('本地备份',text('仅备份「'+org.name+'」的数据库和附件。选择同一个目录即可增量保存，每个时间点都可以单独恢复。'));
  panel.classList.add('backup-panel');
  detail.append(panel);
  const modes=node('div',{class:'backup-modes'});
  const download=button('下载到本机',()=>chooseMode(false));
  const upload=button('从目录恢复',()=>chooseMode(true));
  modes.append(download,upload);
  const pick=button('选择目录',async()=>{
    pick.disabled=download.disabled=upload.disabled=true;
    try{await selectDirectory();}catch(e){
      if(e.name!=='AbortError'){folder.textContent='请重新选择可用目录';report(e);}
    }
    finally{pick.disabled=download.disabled=upload.disabled=false;}
  });
  const folder=text('尚未选择目录');
  const snapshots=node('select',{'aria-label':'选择恢复时间点'});
  const restorePoint=field('恢复时间点',snapshots);
  const password=pw('输入总后台登录密码'),phrase=pw('至少 10 个字符'),repeat=pw('再次输入备份口令');
  const repeatLabel=field('确认备份口令',repeat);
  const credentials=node('div',{class:'backup-credentials'},field('平台管理员密码',password),field('备份口令',phrase),repeatLabel);
  const hint=text(''),note=text('');
  const submit=button('开始备份',()=>void start(),true);
  const startStop=node('div',{class:'actions'},submit);
  const setup=node('div',{class:'backup-setup'},modes,hint,
    node('div',{class:'backup-pick'},pick,folder),restorePoint,credentials,note,startStop);
  const label=node('strong',{role:'status'}),meter=node('progress',{'aria-label':'快照进度'}),numbers=text('');
  const pause=button('暂停',()=>control.pause(!control.paused));
  const cancel=button('取消',()=>{control.cancel();pause.disabled=true;cancel.disabled=true;label.textContent='正在取消…';});
  const actions=node('div',{class:'actions'},pause,cancel);
  const help=text('暂停会在当前步骤结束后生效。请保留本页，服务器会在一小时无传输后清理临时数据。');
  const issue=node('p',{role:'alert'});
  const progress=node('div',{class:'backup-progress'},label,meter,numbers,actions,issue,help);
  progress.hidden=true;
  panel.append(setup,progress);
  let parent,points=[],restore=false,fresh=true,control,job,stage='';
  const supported=!!(window.isSecureContext&&window.showDirectoryPicker&&crypto.subtle);
  if(!supported)panel.prepend(node('p',{role:'alert'},'读写本机目录需要桌面版 Chrome 或 Edge。请通过 HTTPS 或本机 localhost 打开总后台。'));
  pick.disabled=!supported;

  async function send(action,body,index){
    const binary=body instanceof ArrayBuffer;
    const cancellable=['read','write','step','keepalive'].includes(action);
    const response=await fetch(path+action+(index===undefined?'':'?index='+index),{
      signal:cancellable?control.signal:undefined,
      method:'POST',headers:{authorization:'Bearer '+token(),...(job?{'x-snapshot-job':job}:{}),
        'content-type':binary?'application/octet-stream':'application/json'},
      body:binary?body:body?JSON.stringify(body):undefined,cache:'no-store',
    });
    if(!response.ok){
      const info=await response.json().catch(()=>({}));
      const message=response.status===401&&!body?.password?'登录已过期，请重新登录总后台':info.message;
      throw Object.assign(new Error(message||'传输失败，请检查网络或代理设置'),{status:response.status});
    }
    return action==='read'?response.arrayBuffer():response.json();
  }
  function chooseMode(value){
    restore=value;
    download.setAttribute('aria-pressed',String(!restore));upload.setAttribute('aria-pressed',String(restore));
    restorePoint.hidden=!restore;
    parent=null;points=[];snapshots.replaceChildren();
    folder.textContent='尚未选择目录';
    phrase.value=repeat.value='';
    repeatLabel.hidden=true;
    submit.disabled=true;
    submit.textContent=restore?'上传并恢复':'开始备份';
    startStop.replaceChildren(submit);
    if(restore&&org.enabled)startStop.append(lifecycle(org,error,()=>{restoreAfterStop.add(org.id);return render();},'停用组织','stop'));
    if(restore&&!org.enabled)startStop.append(lifecycle(org,error,render,'启用组织','start'));
    note.textContent='备份口令只在本机使用，请单独保管。数据块已加密，目录清单可读。遗失口令无法恢复。';
    hint.textContent=restore?(org.enabled?'请先停用组织，再选择之前保存的目录。':'选择备份目录和恢复时间点。')+'服务器会按清单合并数据，恢复结果不包含该时间点之后的改动。':
      '备份当前数据时，运行中的组织会短暂停用，准备好后自动重启。选择之前的目录可复用已下载的数据块。';
    error.textContent='';
  }
  chooseMode(restoreAfterStop.delete(org.id));
  async function selectDirectory(){
    error.textContent='';
    const dir=await window.showDirectoryPicker({id:'org-os-backup',mode:restore?'read':'readwrite'});
    parent=null;submit.disabled=true;folder.textContent='正在读取目录…';snapshots.replaceChildren();
    const {root,info}=await directoryInfo(dir,org,!restore);
    fresh=!info;
    repeatLabel.hidden=!fresh;
    folder.textContent=root.name+(fresh?' · 新目录':' · 已有备份目录');
    if(restore){
      const damaged=[];
      points=await listSnapshots(root,org,id=>damaged.push(id.slice(0,8)));
      if(damaged.length)error.textContent='已跳过 '+damaged.length+' 份损坏或不匹配的清单，请检查目录。';
      snapshots.replaceChildren(...points.map(point=>node('option',{value:point.id},date(point.createdAt)+' · '+point.count+' 个文件 · '+bytes(point.size)+' · '+point.id.slice(0,8))));
      if(!points.length)throw new Error('这个目录还没有完整快照');
    }
    parent=dir;
    submit.disabled=restore&&(org.enabled||org.phase!=='stopped');
  }

  function display(title,done,total,network){
    stage=title;
    if(!control.paused)label.textContent=title;
    if(!total){meter.removeAttribute('value');numbers.textContent='';return;}
    meter.max=total;meter.value=done;
    numbers.textContent=Math.floor(done/total*100)+'% · '+bytes(done)+' / '+bytes(total)+
      (network===undefined?'':' · 实际传输 '+bytes(network)+' · 复用 '+bytes(done-network));
  }
  async function transfer(repo,snapshot,login){
    const begin=await send(restore?'import':'export',restore?{password:login,snapshot}:{password:login});
    job=begin.job;
    let status=begin,network=0;
    if(restore){
      const {blocks,size}=snapshot.manifest;
      while(!status.ready){
        if(status.checked!==undefined)display('正在校验合并后的文件',status.checked,size);
        else display('正在上传并在服务器合并',status.done,size,network);
        if(!status.need){status=await control.retry(()=>send('step'));continue;}
        const i=status.index;
        const data=await control.retry(()=>repo.load(blocks[i]));
        status=await control.retry(()=>send('write',data,i));
        network+=data.byteLength;
      }
      display('即将切换到所选快照',size,size,network);
    }else{
      while(!status.snapshot){
        display('正在计算文件清单',status.done,status.total);
        status=await control.retry(()=>send('step'));
      }
      const {blocks,size}=status.snapshot.manifest,verified=new Set();
      let done=0,lastRequest=Date.now();
      display('正在校验本机内容并下载',0,size,network);
      for(const [i,block] of blocks.entries()){
        await control.gate();
        if(Date.now()-lastRequest>300000){
          await control.retry(()=>send('keepalive'));
          lastRequest=Date.now();
        }
        if(!verified.has(block.hash)&&!await control.retry(()=>repo.reuse(block))){
          const data=await control.retry(()=>send('read',null,i));
          lastRequest=Date.now();
          await control.retry(()=>repo.save(block,data));
          network+=data.byteLength;
        }
        verified.add(block.hash);done+=block.size;
        display('正在校验本机内容并下载',done,size,network);
      }
      snapshot=status.snapshot;
    }
    await control.gate();
    actions.hidden=true;
    if(!restore)await repo.publish(snapshot);
    let result;
    try{result=await send('finish');}
    catch(e){
      if(!e.status||e.status>=500)throw new Error(restore?'未能确认切换结果，请先核对平台操作记录。':'快照已写入电脑，请确认服务器临时目录已清理。');
      throw e;
    }
    job=null;
    return result;
  }

  async function start(){
    if(active.has(org.id)||!parent)return;
    error.textContent='';
    const point=points.find(item=>item.id===snapshots.value);
    if(!password.value||!phrase.value){error.textContent='请填写平台管理员密码和备份口令';return;}
    if(fresh&&phrase.value!==repeat.value){error.textContent='两次备份口令不一致';return;}
    if(restore&&!confirm('将「'+org.name+'」恢复到 '+date(point.createdAt)+'？\n旧数据目录会保留，原登录将失效。其他组织、平台配置和共享授权不会改变。'))return;
    if(!restore&&org.enabled&&!confirm('准备备份时将短暂停用「'+org.name+'」，随后自动重启。现在继续吗？'))return;
    active.set(org.id,panel);
    setup.hidden=true;progress.hidden=false;actions.hidden=false;
    pause.disabled=cancel.disabled=false;pause.textContent='暂停';
    control=transferControl((paused,reason)=>{
      pause.textContent=paused?'继续':'暂停';
      label.textContent=paused?'已暂停 · 完成当前块后等待继续':stage;
      issue.textContent=reason?reason+'。请检查后点“继续”，或取消传输。':'';
    });
    const login=password.value;
    let complete=false,code;
    password.value='';
    try{
      display('正在打开加密目录');
      const repo=await unlockDirectory(parent,org,phrase.value,!restore);
      phrase.value=repeat.value='';
      const snapshot=restore?await point.load():null;
      if(restore&&snapshot.manifest?.id!==point.id)throw new Error('所选快照已变化，请重新选择');
      await control.gate();
      display(restore?'正在检查清单与可用空间':'正在准备组织数据');
      const result=await transfer(repo,snapshot,login);
      complete=true;
      label.textContent=restore?'恢复成功，检查后可启用组织':'备份完成，已校验本地数据';
      code=result.activation_code;
    }catch(e){
      const aborted=e===cancelled;
      label.textContent=aborted?'传输已取消':e.message;
      if(job){
        try{await send('cancel');}
        catch{label.textContent+='。连接中断，请刷新后确认服务器上的传输状态。';}
        job=null;
      }
    }finally{
      active.delete(org.id);
      help.hidden=true;
      issue.textContent='';
      phrase.value=repeat.value='';
      if(!complete)meter.hidden=true;
      actions.hidden=false;
      actions.replaceChildren(button('返回备份与恢复',()=>render(),true));
      if(restore&&complete)actions.append(lifecycle(org,error,render,'启用组织','start'));
      if(code)actions.append(button('未激活账号？查看激活码',()=>activation(org,code)));
    }
  }
  void send('status').then(status=>{
    if(!status.active||active.has(org.id))return;
    const release=button('结束上次传输',async()=>{
      if(active.has(org.id))return;
      if(!password.value){error.textContent='请先填写平台管理员密码';return;}
      if(!confirm('结束该组织正在进行的传输并移除服务器临时数据？请先确认没有其他管理员在操作。'))return;
      job=status.job;
      try{await send('reset',{password:password.value});}
      catch(e){if(e.status!==410){report(e);return;}}
      finally{job=null;}
      await render();
    });
    setup.prepend(node('div',{class:'backup-pick'},text(status.resumable?'有一项上传尚未结束。选择同一快照即可继续恢复。':'有传输尚未结束。请先确认原传输状态，结束后可复用本机已有数据块。'),release));
    if(status.resumable)chooseMode(true);
  }).catch(report);
}
