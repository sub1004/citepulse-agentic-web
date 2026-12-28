// Only bundled public assets are served. No outbound requests or visitor data storage.
export default {
  async fetch(request) {
    const path=new URL(request.url).pathname;
    const file=['/','/citepulse','/citepulse/'].includes(path)?'/index.html':path;
    if(!Object.hasOwn(assets,file)) return new Response('Not found',{status:404});
    const [mime,source]=assets[file];
    const headers={'Content-Type':mime+(mime==='application/pdf'?'':'; charset=utf-8'),
      'Cache-Control':'no-cache','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
    if(['/agent-manifest.json','/links.json','/citepulse.network.json'].includes(file)){
      headers['Access-Control-Allow-Origin']='*';
      headers['Access-Control-Allow-Methods']='GET, HEAD, OPTIONS';
    }
    if (request.method==='OPTIONS') return new Response(null,{status:204,headers});
    if (!['GET','HEAD'].includes(request.method)) return new Response(null,{status:405,headers:{Allow:'GET, HEAD, OPTIONS'}});
    const body=mime==='application/pdf'?Uint8Array.from(atob(source),c=>c.charCodeAt(0)):source;
    return new Response(request.method==='HEAD'?null:body,{headers});
  }
};
