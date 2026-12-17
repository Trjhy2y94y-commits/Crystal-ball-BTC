// Read-through public feeds. No credentials. Refresh only on requests, not a cron.
const DAY=86400000,HOUR=3600000;
const ids=['M2SL','CPIAUCSL','FEDFUNDS','PPIACO','WALCL','WTREGEN','RRPONTSYD','DGS2','DGS10','DEXUSEU','DTWEXBGS','SP500','NASDAQCOM','DCOILWTICO','DCOILBRENTEU','VIXCLS','PCEPI'];
const monthly=new Set(['M2SL','CPIAUCSL','FEDFUNDS','PPIACO','PCEPI']),required=ids.slice(0,11);
const feeds={Fed:'https://www.federalreserve.gov/feeds/press_monetary.xml',SEC:'https://www.sec.gov/news/pressreleases.rss',Cloudflare:'https://blog.cloudflare.com/rss/',Decrypt:'https://decrypt.co/feed',Cointelegraph:'https://cointelegraph.com/rss'};
const iso=t=>new Date(t).toISOString().slice(0,10);
const maxAge=id=>id==='M2SL'?100:monthly.has(id)?70:30;
const json=(j,headers={})=>new Response(JSON.stringify(j),{headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',...headers}});
const pending=new Map();
async function download(url,fetcher){const r=await fetcher(url,{signal:AbortSignal.timeout(12000),headers:{'User-Agent':'CrystalBallCrypto public-data reader','Accept':'*/*'}});if(!r.ok)throw Error('HTTP '+r.status);const s=await r.text();if(s.length>1500000)throw Error('oversize');return s}
export function parseFred(s,id,now){const lines=s.trim().replace(/^\uFEFF/,'').split(/\r?\n/);if(lines.shift()?.split(',').at(-1)?.replace(/"/g,'')!==id)throw Error('wrong series');const rows=new Map();for(const line of lines){const [d,v]=line.split(',');if(/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&Date.parse(d)<=now&&v?.trim()&&Number.isFinite(Number(v)))rows.set(d,Number(v));}const a=[...rows].sort((a,b)=>a[0].localeCompare(b[0])).slice(monthly.has(id)?-36:-60);if(!a.length||now-Date.parse(a.at(-1)[0])>maxAge(id)*DAY)throw Error('stale series');if(['M2SL','CPIAUCSL'].includes(id)){const d=a.at(-1)[0];if(a.at(-1)[1]<=0||!a.some(x=>x[0].slice(0,7)===String(+d.slice(0,4)-1)+d.slice(4,7)&&x[1]>0))throw Error('missing annual denominator')}return a;}
const decode=s=>s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g,'$1').replace(/<[^>]*>/g,'').replace(/&(amp|lt|gt|quot|apos|#39);/g,(_,k)=>({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",'#39':"'"})[k]).trim();
export function parseRss(s,source,now){const out=[];for(const m of s.matchAll(/<(item|entry)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/gi)){const x=m[2],tag=n=>decode(x.match(new RegExp('<'+n+'(?:\\s[^>]*)?>([\\s\\S]*?)<\\/'+n+'>','i'))?.[1]||''),title=tag('title'),url=tag('link')||decode(x.match(/<link[^>]+href=["']([^"']+)["']/i)?.[1]||''),t=Date.parse(tag('pubDate')||tag('published')||tag('updated')||tag('dc:date'));if(title&&/^https:\/\//.test(url)&&Number.isFinite(t)&&t<=now&&now-t<=7*DAY)out.push({title:title.slice(0,400),url,publishedAt:new Date(t).toISOString(),source,provider:'RSS'});}return out.sort((a,b)=>b.publishedAt.localeCompare(a.publishedAt)).slice(0,12);}
export async function collect(kind,now,fetcher=fetch){if(kind==='macro'){const series={},units={},missing={};for(let i=0;i<ids.length;i+=5){await Promise.all(ids.slice(i,i+5).map(async id=>{try{const url='https://fred.stlouisfed.org/graph/fredgraph.csv?id='+id+'&cosd='+iso(now-800*DAY),a=parseFred(await download(url,fetcher),id,now);series[id]=a;units[id]={source:url,observationDate:a.at(-1)[0],publicationDate:null,retrievalMode:'Cloudflare read-through'};}catch(e){missing[id]={ok:false,error:String(e).slice(0,120)}}}));}if(!required.every(id=>series[id]))throw Error('required FRED source unavailable');return {source:'FRED official CSV',updatedAt:new Date(now).toISOString(),series,units,missing};}
const sources={},items=[];await Promise.all(Object.entries(feeds).map(async ([name,url])=>{try{const a=parseRss(await download(url,fetcher),name,now);sources[name]={ok:true,items:a.length};items.push(...a)}catch(e){sources[name]={ok:false,error:String(e).slice(0,120)}}}));if(!items.some(x=>now-Date.parse(x.publishedAt)<=3*DAY))throw Error('no recent RSS');return {retrievedAt:new Date(now).toISOString(),sources,items:items.sort((a,b)=>b.publishedAt.localeCompare(a.publishedAt)).slice(0,30)};}
// API paths never collide with bundled static assets. Health proves execution independently.
export function createHandler({fetcher=fetch,cacheProvider=()=>caches.default,clock=()=>Date.now()}={}){return {async fetch(request,env,ctx){
 const url=new URL(request.url),now=clock(),health=url.pathname==='/api/crystal/health',kind=({'/api/crystal/macro':'macro','/api/crystal/news':'news','/data/macro-us.json':'macro','/data/market-news.json':'news'})[url.pathname];
 if(request.method!=='GET'||(!kind&&!health))return env.ASSETS.fetch(request);
 const cache=cacheProvider(),version='crystal-refresh-v2',headers={'X-Crystal-Worker':version};
 const keyFor=(k,part)=>new Request(url.origin+'/__crystal_refresh_v2/'+k+'/'+part);
 async function cached(k,part){try{const hit=await cache.match(keyFor(k,part));return hit?await hit.json():null}catch{return null}}
 async function put(k,part,value,seconds){await cache.put(keyFor(k,part),new Response(JSON.stringify(value),{headers:{'Content-Type':'application/json','Cache-Control':'public, max-age='+seconds}}))}
 if(health){return json({worker:version,checkedAt:new Date(now).toISOString(),mode:'request-driven',macro:await cached('macro','attempt'),news:await cached('news','attempt')},headers)}
 const ttl=kind==='macro'?6*HOUR:30*60000,stamp=j=>Date.parse(kind==='macro'?j?.updatedAt:j?.retrievedAt);
 let stored=await cached(kind,'data'),source=stored?'edge-cache':'static';
 if(!stored){try{const asset=new URL(kind==='macro'?'/data/macro-us.json':'/data/market-news.json',url.origin);const r=await env.ASSETS.fetch(new Request(asset));if(r.ok)stored=await r.json()}catch{}}
 let attempt=await cached(kind,'attempt'),t=stamp(stored),stale=!Number.isFinite(t)||t>now||now-t>=ttl;
 const lock=keyFor(kind,'data').url;
 if(stale&&(!attempt||now-Date.parse(attempt.at)>=900000)&&!pending.has(lock)){
  const startedAt=new Date(now).toISOString();attempt={at:startedAt,status:'running'};
  const refresh=(async()=>{try{
   // Cache failures must not prevent upstream retrieval; the diagnostic records both.
   try{await put(kind,'attempt',attempt,900)}catch(e){console.warn('CRYSTAL_CACHE_WRITE_FAILED',kind,String(e))}
   const j=await collect(kind,clock(),fetcher);
   await put(kind,'data',j,604800);
   await put(kind,'attempt',{at:startedAt,finishedAt:new Date(clock()).toISOString(),status:'success',retrievedAt:new Date(stamp(j)).toISOString()},900);
   return j;
  }catch(e){const failure={at:startedAt,finishedAt:new Date(clock()).toISOString(),status:'failed',error:String(e).slice(0,250)};try{await put(kind,'attempt',failure,900)}catch{}console.warn('CRYSTAL_REFRESH_FAILED',kind,String(e));return null}finally{pending.delete(lock)}})();
  pending.set(lock,refresh);ctx.waitUntil(refresh);
 }
 const outHeaders={...headers,'X-Crystal-Refresh':source,'X-Crystal-Refresh-State':stale?(attempt?.status||'pending'):'fresh','X-Crystal-Retrieved-At':Number.isFinite(t)?new Date(t).toISOString():'unknown'};
 if(!stored)return new Response(JSON.stringify({error:'snapshot unavailable; refresh requested'}),{status:503,headers:{'Content-Type':'application/json','Cache-Control':'no-store',...outHeaders}});
 return json(stored,outHeaders);
 }}}
export default createHandler();
