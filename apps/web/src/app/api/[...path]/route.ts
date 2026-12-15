import type { NextRequest } from 'next/server';

export const runtime='nodejs';
export const dynamic='force-dynamic';

type Params={params:Promise<{path:string[]}>};

async function proxy(request:NextRequest,{params}:Params) {
  if(process.env.ORG_FRONTEND_ONLY==='1')return Response.json({message:'请通过组织站点访问'}, {status:404});
  const {path}=await params;
  if(path[0]?.toLowerCase()==='internal')return Response.json({message:'接口不存在'},{status:404});
  const origin=(process.env.API_UPSTREAM||'http://127.0.0.1:3001').replace(/\/$/,'');
  const url=`${origin}/api/${path.map(encodeURIComponent).join('/')}${request.nextUrl.search}`;
  const headers=new Headers();
  for(const name of ['authorization','content-type','accept','idempotency-key','if-none-match']) {
    const value=request.headers.get(name);
    if(value)headers.set(name,value);
  }
  try {
    const response=await fetch(url,{method:request.method,headers,
      body:['GET','HEAD'].includes(request.method)?undefined:request.body,
      duplex:'half',signal:request.signal,redirect:'manual',cache:'no-store'} as RequestInit & {duplex:string});
    const outgoing=new Headers();
    for(const name of ['content-type','content-disposition','cache-control','location','etag','vary','x-content-type-options','x-organization-changes']) {
      const value=response.headers.get(name);
      if(value)outgoing.set(name,value);
    }
    if(!/^media\/[a-f0-9-]{36}\/thumbnail$/i.test(path.join('/')))outgoing.set('Cache-Control','no-store');
    return new Response(response.body,{status:response.status,headers:outgoing});
  } catch {
    return Response.json({message:'API 服务暂时不可用'},{status:502});
  }
}

export {proxy as GET,proxy as POST,proxy as PATCH,proxy as DELETE,proxy as PUT};
