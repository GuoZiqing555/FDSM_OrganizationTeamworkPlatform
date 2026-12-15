import {createHash,randomBytes,randomUUID} from 'node:crypto';

const digest=code=>createHash('sha256').update(code).digest('hex');
const codeFrom=value=>{
  if(typeof value!=='string'||value.length>800)return null;
  const raw=value.trim();
  if(/^[a-f0-9]{48}$/i.test(raw))return raw.toLowerCase();
  try{
    const url=new URL(raw);
    return ['http:','https:'].includes(url.protocol)&&!url.username&&!url.password?
      url.pathname.match(/^\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\/)?(?:public\/projects|share\/activities)\/([a-f0-9]{48})\/?$/i)?.[1].toLowerCase()??null:null;
  }catch{return null;}
};

export function deploymentSharing({query,one,run,find,organization,internal,record,serial,uuid,fail,eventLinkCode,publicOrigin,federation}){
  const byId=id=>uuid(id)?one('SELECT * FROM grants WHERE id=?',id):null;
  const byCode=value=>{
    const code=codeFrom(value);
    return code?one('SELECT * FROM grants WHERE code_digest=?',digest(code)):null;
  };
  const expired=(row,now)=>row.expires!==0&&row.expires<=now;
  const status=(row,now=Date.now())=>{
    if(!['accepted','pending'].includes(row.status))return row.status;
    if(row.public_id){
      const parent=byId(row.public_id);
      if(!parent||parent.status!=='accepted')return 'revoked';
      if(expired(parent,now))return 'expired';
    }
    return expired(row,now)?'expired':row.status;
  };
  function summary(row){
    const {code_digest,remote_grant,remote_host_name,...grant}=row;
    return {...grant,expires:row.expires||null,members:JSON.parse(row.members),host_name:remote_host_name||find(row.host)?.settings.name,
      guest_name:row.guest?find(row.guest)?.settings.name:undefined,status:status(row)};
  }
  const admin=actor=>{if(actor.role!=='admin')fail(403,'仅组织管理员可设置共享');};
  const memberRows=(source,actor)=>query(`SELECT * FROM grants WHERE guest=? AND status='accepted' AND (expires=0 OR expires>?)
    AND EXISTS(SELECT 1 FROM json_each(members) WHERE value=?) ORDER BY rowid DESC LIMIT 500`,source.id,Date.now(),actor.id);
  const fullGrant=row=>row.access==='edit'&&row.link_kind==='organization';
  function snapshot(row,editable=false,workspaceView=false){
    const host=organization(row.host);
    return internal(host,{action:'snapshot',project_id:row.project_id,event_id:row.event_id,
      show_text:fullGrant(row)&&editable||!!row.show_text,editable,workspace_view:workspaceView,full_access:fullGrant(row)&&editable})
      .then(data=>({...data,host_origin:publicOrigin(host)||'http://127.0.0.1:'+host.web_port}));
  }
  function insert({id,host,guest,projectId,projectName,eventId,eventName,access,expires,initialStatus,members=[],showText,code=null,publicId=null,linkKind=null}){
    run(`INSERT INTO grants(id,host,guest,project_id,project_name,event_id,event_name,access,expires,status,members,show_text,code_digest,public_id,link_kind)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,id,host,guest,projectId,projectName,eventId,eventName,access,expires,initialStatus,JSON.stringify(members),Number(showText),code?digest(code):null,publicId,linkKind);
  }
  function rememberNames(row,projectName,eventName){
    if(row.remote_peer){
      run('UPDATE grants SET project_name=?,event_name=? WHERE id=?',projectName,eventName??row.event_name,row.id);
      return;
    }
    if(row.event_id){
      if(projectName!==row.project_name||eventName&&eventName!==row.event_name)
        run('UPDATE grants SET project_name=?,event_name=COALESCE(?,event_name) WHERE host=? AND event_id=?',
          projectName,eventName??null,row.host,row.event_id);
      return;
    }
    if(projectName!==row.project_name)
      run('UPDATE grants SET project_name=? WHERE host=? AND project_id=? AND event_id IS NULL',projectName,row.host,row.project_id);
  }
  async function workbench(source,actor){
    const rows=memberRows(source,actor).filter(row=>status(row)==='accepted');
    const batches=new Map();
    for(const row of rows){
      const key=row.remote_peer?'peer:'+row.remote_peer:row.host;
      const batch=batches.get(key)||[];
      batch.push(row);
      batches.set(key,batch);
    }
    let remoteUnavailable=false;
    const results=await Promise.allSettled([...batches].map(async([host,grants])=>{
      if(grants[0].remote_peer){
        const byRemote=new Map(grants.map(grant=>[grant.remote_grant,grant.id]));
        const response=await federation.call(grants[0].remote_peer,{action:'workbench',guest_organization:source.id,grants:[...byRemote.keys()]});
        if(response.unavailable)remoteUnavailable=true;
        return response.items.flatMap(item=>{
          const row=byId(byRemote.get(item.grant));
          if(!row||status(row)!=='accepted'||!JSON.parse(row.members).includes(actor.id))return [];
          rememberNames(row,item.project.name,item.events[0]?.canonical_name);
          return [{...item,grant:row.id}];
        });
      }
      const org=organization(host);
      const byGrant=new Map(grants.map(grant=>[grant.id,grant]));
      const items=await internal(org,{action:'workspace_shares',targets:grants.map(row=>({grant:row.id,project_id:row.project_id,event_id:row.event_id}))});
      return items.flatMap(item=>{
        const row=byId(item.grant);
        if(!row||!byGrant.has(row.id)||status(row)!=='accepted'||!JSON.parse(row.members).includes(actor.id))return [];
        rememberNames(row,item.project.name,item.events[0]?.canonical_name);
        return [{...item,host_name:org.settings.name}];
      });
    }));
    return {items:results.flatMap(result=>result.status==='fulfilled'?result.value:[]),unavailable:remoteUnavailable||results.some(result=>result.status==='rejected')};
  }
  async function offer(source,actor,request){
    admin(actor);
    const isPublic=request.mode==='public';
    const guest=isPublic?null:organization(request.guest);
    if(guest?.id===source.id||!uuid(request.project_id)||request.event_id!=null&&!uuid(request.event_id)||
      !isPublic&&!['view','edit'].includes(request.access)||!Number.isInteger(request.days)||request.days<1||request.days>365)
      fail(400,'请确认要分享的内容、访问权限和有效期');
    const project=await internal(source,{action:'inspect',project_id:request.project_id,event_id:request.event_id});
    if(guest&&one(`SELECT id FROM grants WHERE host=? AND guest=? AND project_id=? AND event_id IS ? AND public_id IS NULL
      AND status IN ('pending','accepted') AND expires>?`,source.id,guest.id,project.id,request.event_id??null,Date.now()))
      fail(409,'该组织已有此内容的有效共享邀请');
    const full=!isPublic&&request.full_access===true;
    const id=randomUUID(),code=randomBytes(24).toString('hex'),access=isPublic?'view':full?'edit':request.access;
    insert({id,host:source.id,guest:guest?.id||'',projectId:project.id,projectName:project.name,eventId:request.event_id??null,
      eventName:project.event_name??null,access,expires:Date.now()+request.days*86400000,initialStatus:isPublic?'accepted':'pending',
      showText:full||request.show_text===true,code,linkKind:full?'organization':undefined});
    record('share_offered',source.id,{grant:id,actor:actor.id,guest:guest?.id||null,project:project.id,event:request.event_id??null,access,public:isPublic});
    const grant=summary(byId(id));
    const publicPath='/public/projects/'+code+'?platform='+federation.id;
    const origin=publicOrigin(source);
    return {...grant,code,...(isPublic?{public_path:publicPath,...(origin?{public_url:origin+publicPath}:{})}:{})};
  }
  function eventLink(source,row){
    const path=(row.link_kind==='organization'?'/share/activities/':'/public/projects/')+eventLinkCode(row.id)+'?platform='+federation.id;
    const origin=publicOrigin(source);
    return {id:row.id,kind:row.link_kind,path,url:origin?origin+path:null};
  }
  function eventLinks(source,actor,request){
    admin(actor);
    if(!uuid(request.project_id)||request.event_id!=null&&!uuid(request.event_id))fail(400,'请选择要分享的项目或活动');
    const eventId=request.event_id??null;
    const forScope=eventId?'event_id=?':'event_id IS NULL AND project_id=?';
    const scopeId=eventId??request.project_id;
    if(request.action==='event_links'){
      return query(`SELECT * FROM grants WHERE host=? AND guest='' AND ${forScope}
        AND status='accepted' AND link_kind IS NOT NULL`,source.id,scopeId).map(row=>eventLink(source,row));
    }
    const kind=request.kind;
    if(!['organization','public'].includes(kind))fail(400,'请选择分享方式');
    return serial('event-link:'+source.id+':'+(eventId||request.project_id)+':'+kind,async()=>{
      const project=await internal(source,{action:'inspect',project_id:request.project_id,event_id:eventId});
      const prior=one(`SELECT * FROM grants WHERE host=? AND guest='' AND ${forScope} AND status='accepted'
        AND link_kind=?`,source.id,scopeId,kind);
      if(prior)return eventLink(source,prior);
      const id=randomUUID(),access=kind==='organization'?'edit':'view';
      insert({id,host:source.id,guest:'',projectId:project.id,projectName:project.name,eventId,eventName:project.event_name??null,
        access,expires:0,initialStatus:'accepted',showText:kind==='organization',code:eventLinkCode(id),linkKind:kind});
      record('share_offered',source.id,{grant:id,actor:actor.id,project:project.id,event:eventId,access,kind});
      return eventLink(source,byId(id));
    });
  }
  async function redeemFromPeer(source,actor,peer,code){
    return serial('remote-redeem:'+source.id+':'+peer+':'+digest(code),async()=>{
      const info=await federation.call(peer,{action:'redeem',code,guest_organization:source.id});
      const existing=one("SELECT id,members FROM grants WHERE remote_peer=? AND remote_grant=? AND guest=? AND status='accepted'",peer,info.id,source.id);
      const id=existing?.id||randomUUID(),members=[...new Set([...(existing?JSON.parse(existing.members):[]),actor.id])];
      if(members.length>250)fail(409,'共享成员已满，请先调整访问人员');
      if(existing)run('UPDATE grants SET members=?,remote_host_name=? WHERE id=?',JSON.stringify(members),info.host_name,id);
      else{
        insert({id,host:'',guest:source.id,projectId:info.project_id,projectName:info.project_name,eventId:info.event_id,
          eventName:info.event_name,access:info.access,expires:info.expires,initialStatus:'accepted',members,showText:false,linkKind:info.link_kind});
        run('UPDATE grants SET remote_peer=?,remote_grant=?,remote_host_name=? WHERE id=?',peer,info.id,info.host_name,id);
      }
      record('share_redeemed',source.id,{grant:id,actor:actor.id,peer});
      return summary(byId(id));
    });
  }
  async function redeem(source,actor,request){
    admin(actor);
    const code=codeFrom(request.code);
    if(!code)fail(400,'请输入有效的分享码或链接');
    const peer=federation.issuer(request.code.trim());
    if(peer)return redeemFromPeer(source,actor,peer,code);
    const found=byCode(request.code);
    const usable=row=>row&&row.host!==source.id&&(!row.guest||row.guest===source.id)&&['pending','accepted'].includes(status(row));
    if(!usable(found))fail(404,'共享码无效、已失效或未分享给本组织');
    return serial(found.id,async()=>{
      const row=byId(found.id);
      if(!usable(row))fail(404,'共享码已失效');
      await internal(organization(row.host),{action:'inspect',project_id:row.project_id,event_id:row.event_id});
      if(!usable(row))fail(404,'共享码已过期');
      let id=row.id;
      if(!row.guest){
        const existing=one("SELECT * FROM grants WHERE public_id=? AND guest=? AND status='accepted'",row.id,source.id);
        if(existing)id=existing.id;
        else{
          id=randomUUID();
          insert({id,host:row.host,guest:source.id,projectId:row.project_id,projectName:row.project_name,eventId:row.event_id,
            eventName:row.event_name,access:row.access,expires:row.expires,initialStatus:'accepted',showText:!!row.show_text,publicId:row.id,linkKind:row.link_kind});
        }
      }
      const target=byId(id),members=[...new Set([...JSON.parse(target.members),actor.id])];
      if(members.length>250)fail(409,'共享成员已满，请先调整访问人员');
      run("UPDATE grants SET status='accepted',members=? WHERE id=?",JSON.stringify(members),id);
      record('share_redeemed',source.id,{grant:id,actor:actor.id});
      return summary(byId(id));
    });
  }
  async function handle(source,actor,request){
    const action=request.action;
    if(action==='organizations'){
      admin(actor);
      return query('SELECT id,settings FROM organizations WHERE enabled=1 AND id<>? ORDER BY rowid',source.id)
        .map(row=>({id:row.id,name:JSON.parse(row.settings).name}));
    }
    if(action==='list'){
      const manager=actor.role==='admin';
      const rows=manager?query('SELECT * FROM grants WHERE host=? OR guest=? ORDER BY rowid DESC LIMIT 500',source.id,source.id):memberRows(source,actor);
      return {organization:source.id,grants:rows.map(summary).filter(row=>manager||row.status==='accepted').map(row=>manager?row:{...row,members:[]})};
    }
    if(action==='workbench')return workbench(source,actor);
    if(action==='event_links'||action==='create_event_link')return eventLinks(source,actor,request);
    if(action==='offer')return serial('offer:'+source.id,()=>offer(source,actor,request));
    if(action==='redeem')return redeem(source,actor,request);
    if(!uuid(request.grant))fail(400,'请先选择共享项目');
    const found=byId(request.grant);
    if(!found||![found.host,found.guest].includes(source.id))fail(404,'共享入口不存在');
    return serial(found.public_id||found.id,async()=>{
      const row=byId(found.id),grant=summary(row);
      if(action==='revoke'){
        admin(actor);
        if(['pending','accepted'].includes(row.status)){
          run("UPDATE grants SET status='revoked',members='[]' WHERE id=?",row.id);
          record('share_revoked',source.id,{grant:row.id,actor:actor.id});
        }
        return summary(byId(row.id));
      }
      if(action==='respond'){
        admin(actor);
        if(row.guest!==source.id||!['pending','accepted'].includes(grant.status))fail(403,'共享邀请已失效或无法处理');
        if(!Array.isArray(request.members)||request.members.length<1||request.members.length>250||request.members.some(id=>!uuid(id)))
          fail(400,'请选择可访问的本组织成员');
        const members=[...new Set(request.members)];
        if((await internal(source,{action:'members',ids:members})).length!==members.length)fail(409,'部分人员已不可用，请刷新后重新选择');
        if(!['pending','accepted'].includes(status(row)))fail(403,'共享邀请已过期');
        run("UPDATE grants SET status='accepted',members=? WHERE id=?",JSON.stringify(members),row.id);
        record('share_members_updated',source.id,{grant:row.id,actor:actor.id,count:members.length});
        return summary(byId(row.id));
      }
      if(grant.status!=='accepted'||row.guest!==source.id||!grant.members.includes(actor.id))fail(403,'当前账号没有共享项目访问权限');
      const editable=row.access==='edit'&&(fullGrant(row)||['admin','manager','teacher','secretary','staff'].includes(actor.role));
      if(row.remote_peer){
        if(!['project','deadlines','change','add','workspace_operation'].includes(action))fail(400,'未知共享操作');
        if(action!=='project'&&!editable)fail(403,'当前账号没有编辑此共享项目的权限');
        const result=await federation.call(row.remote_peer,{action,grant:row.remote_grant,guest_organization:source.id,
          organization_name:source.settings.name,actor:{id:actor.id,name:actor.name},editable,workspace_view:request.workspace_view===true,
          deadline_event:request.deadline_event,redundancy:request.redundancy,change:request.change,addition:request.addition,operation:request.operation});
        if(action==='project'){
          rememberNames(row,result.project.name,result.events[0]?.canonical_name);
          return {...result,grant:{...summary(byId(row.id)),members:[]}};
        }
        if(['change','add'].includes(action)&&!result.replayed)record(action==='add'?'shared_add':'shared_edit',source.id,{grant:row.id,peer:row.remote_peer,actor:actor.id});
        return result;
      }
      if(action==='project'){
        const data=await snapshot(row,editable,request.workspace_view===true);
        if(status(row)!=='accepted')fail(403,'共享已过期');
        rememberNames(row,data.project.name,data.events[0]?.canonical_name);
        return {...data,grant:{...summary(byId(row.id)),members:[]}};
      }
      if(action==='deadlines'){
        if(!editable)fail(403,'当前账号没有编辑此共享项目的权限');
        return internal(organization(row.host),{action,project_id:row.project_id,event_id:row.event_id,
          deadline_event:request.deadline_event,redundancy:request.redundancy,full_access:fullGrant(row)});
      }
      if(!['change','add','workspace_operation'].includes(action))fail(400,'未知共享操作');
      if(!editable)fail(403,'当前账号没有编辑此共享项目的权限');
      if(action==='workspace_operation'&&!fullGrant(row))fail(403,'当前共享未授权此操作');
      const result=await internal(organization(row.host),{action,project_id:row.project_id,event_id:row.event_id,grant:row.id,
        origin_organization:source.id,origin_account:actor.id,actor_name:actor.name,organization_name:source.settings.name,
        show_text:fullGrant(row)||!!row.show_text,full_access:fullGrant(row),change:request.change,addition:request.addition,operation:request.operation});
      if(action==='change'&&request.change.kind==='project')
        rememberNames(row,result.name||request.change.fields?.name?.trim()||row.project_name);
      if(['change','add'].includes(action)&&!result.replayed)record(action==='add'?'shared_add':'shared_edit',row.host,{grant:row.id,organization:source.id,actor:actor.id,
        kind:action==='add'?request.addition.kind:request.change.kind,id:action==='add'?result.id:request.change.id});
      return result;
    });
  }
  async function publicView(source,request){
    const found=byCode(request.code);
    if(!found||found.host!==source.id||found.guest||found.link_kind==='organization'||status(found)!=='accepted')fail(404,'公开分享链接已失效');
    return serial(found.id,async()=>{
      const row=byId(found.id);
      if(status(row)!=='accepted')fail(404,'公开分享链接已失效');
      const data=await snapshot(row,false,request.workspace_view===true);
      if(status(row)!=='accepted')fail(404,'公开分享链接已过期');
      return {...data,host_name:source.settings.name,scope:row.event_id?'event':'project'};
    });
  }
  async function eventLinkStatus(source,request){
    const row=byCode(request.code);
    if(!row||row.host!==source.id||row.guest||row.link_kind!=='organization'||status(row)!=='accepted')
      fail(404,'活动分享链接已失效');
    await internal(source,{action:'inspect',project_id:row.project_id,event_id:row.event_id});
    if(status(byId(row.id))!=='accepted')fail(404,'活动分享链接已失效');
    return {available:true};
  }
  const activeLink=row=>row&&!row.remote_peer&&!row.guest&&status(row)==='accepted'&&find(row.host);
  const peerParent=(peer,guest,id)=>{
    if(!uuid(id))return null;
    const access=one('SELECT parent FROM federation_grants WHERE id=? AND peer=? AND guest=?',id,peer.id,guest);
    const link=access&&byId(access.parent);
    return activeLink(link)?link:null;
  };
  async function fromPeer(peer,request){
    const guest=request.guest_organization;
    if(!uuid(guest))fail(400,'接收组织无效');
    if(request.action==='redeem'){
      const link=byCode(request.code);
      if(!activeLink(link))fail(404,'分享链接已失效');
      return serial(link.id,async()=>{
        const row=byId(link.id);
        if(!activeLink(row))fail(404,'分享链接已失效');
        const org=organization(row.host);
        const project=await internal(org,{action:'inspect',project_id:row.project_id,event_id:row.event_id});
        if(!activeLink(byId(row.id)))fail(404,'分享链接已失效');
        const prior=one('SELECT id FROM federation_grants WHERE parent=? AND peer=? AND guest=?',row.id,peer.id,guest);
        const id=prior?.id||randomUUID();
        if(!prior){
          run('INSERT INTO federation_grants(id,parent,peer,guest) VALUES(?,?,?,?)',id,row.id,peer.id,guest);
          record('federation_share_redeemed',row.host,{grant:row.id,peer:peer.id,guest});
        }
        rememberNames(row,project.name,project.event_name);
        return {id,host_name:org.settings.name,project_id:row.project_id,project_name:project.name,
          event_id:row.event_id,event_name:project.event_name??null,access:row.access,expires:row.expires,link_kind:row.link_kind};
      });
    }
    if(request.action==='workbench'){
      if(!Array.isArray(request.grants)||request.grants.length>500||request.grants.some(id=>!uuid(id)))fail(400,'共享项目列表无效');
      const groups=new Map();
      for(const id of new Set(request.grants)){
        const row=peerParent(peer,guest,id);
        if(!row)continue;
        const targets=groups.get(row.host)||[];
        targets.push({grant:id,project_id:row.project_id,event_id:row.event_id});
        groups.set(row.host,targets);
      }
      const results=await Promise.allSettled([...groups].map(async([host,targets])=>{
        const org=organization(host),items=await internal(org,{action:'workspace_shares',targets});
        return items.filter(item=>peerParent(peer,guest,item.grant)).map(item=>({...item,host_name:org.settings.name}));
      }));
      return {items:results.flatMap(result=>result.status==='fulfilled'?result.value:[]),unavailable:results.some(result=>result.status==='rejected')};
    }
    const link=peerParent(peer,guest,request.grant);
    if(!link)fail(404,'共享链接已失效');
    return serial(link.id,async()=>{
      const row=peerParent(peer,guest,request.grant);
      if(!row)fail(404,'共享链接已失效');
      const editable=row.access==='edit'&&request.editable===true;
      if(request.action==='project')return snapshot(row,editable,request.workspace_view===true);
      if(request.action==='deadlines'){
        if(!editable)fail(403,'这个链接只允许查看');
        return internal(organization(row.host),{action:'deadlines',project_id:row.project_id,event_id:row.event_id,
          deadline_event:request.deadline_event,redundancy:request.redundancy,full_access:fullGrant(row)});
      }
      if(!['change','add','workspace_operation'].includes(request.action))fail(400,'未知共享操作');
      if(!editable)fail(403,'这个链接只允许查看');
      if(request.action==='workspace_operation'&&!fullGrant(row))fail(403,'当前共享未授权此操作');
      const {actor,organization_name}=request;
      if(!uuid(actor?.id)||typeof actor.name!=='string'||typeof organization_name!=='string')fail(400,'共享操作者无效');
      const origin=digest(peer.id+':'+guest).slice(0,32).replace(/^(........)(....)(....)(....)(............)$/,'$1-$2-$3-$4-$5');
      const result=await internal(organization(row.host),{action:request.action,project_id:row.project_id,event_id:row.event_id,
        grant:request.grant,origin_organization:origin,origin_account:actor.id,actor_name:actor.name,organization_name,
        show_text:fullGrant(row)||!!row.show_text,full_access:fullGrant(row),change:request.change,addition:request.addition,operation:request.operation});
      if(['change','add'].includes(request.action)&&!result.replayed)record(request.action==='add'?'shared_add':'shared_edit',row.host,{grant:row.id,peer:peer.id,guest,actor:actor.id});
      return result;
    });
  }
  return {handle,publicView,eventLinkStatus,summary,fromPeer};
}
