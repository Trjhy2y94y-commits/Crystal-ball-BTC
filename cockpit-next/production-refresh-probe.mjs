// Read-only production verification. No tokens, writes, deploys or paid APIs.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const base='https://crystal-ball-btc-v72.pages.dev/';
const now=Date.now(),DAY=86400000;
async function read(path){
 const r=await fetch(new URL(path,base),{cache:'no-store',headers:{'Cache-Control':'no-cache'},signal:AbortSignal.timeout(20000)});
 assert.ok(r.ok,path+' HTTP '+r.status);
 const body=await r.text();
 return {data:JSON.parse(body),sha256:createHash('sha256').update(body).digest('hex'),etag:r.headers.get('etag'),date:r.headers.get('date'),cache:r.headers.get('cf-cache-status'),worker:r.headers.get('x-crystal-worker'),refreshState:r.headers.get('x-crystal-refresh-state')};
}
function age(value,max){const t=Date.parse(value);assert.ok(Number.isFinite(t)&&t<=now+5000&&now-t<=max,'stale, invalid or future timestamp: '+value);return t}
const tasks=[
 ['worker-health',async()=>{const r=await read('api/crystal/health');assert.equal(r.worker,'crystal-refresh-v2','dynamic Worker response header missing');assert.equal(r.data.worker,'crystal-refresh-v2');return {worker:r.worker,diagnostics:r.data};}],
 ['macro',async()=>{const r=await read('api/crystal/macro'),j=r.data;assert.equal(j.source,'FRED official CSV');assert.equal(r.worker,'crystal-refresh-v2');age(j.updatedAt,6*3600000);for(const id of ['M2SL','CPIAUCSL','FEDFUNDS','PPIACO','WALCL','WTREGEN','RRPONTSYD','DGS2','DGS10','DEXUSEU','DTWEXBGS']){const rows=j.series?.[id],meta=j.units?.[id];assert.ok(Array.isArray(rows)&&rows.length&&rows.every((x,i)=>Array.isArray(x)&&/^\d{4}-\d{2}-\d{2}$/.test(x[0])&&Number.isFinite(Date.parse(x[0]))&&Date.parse(x[0])<=now&&Number.isFinite(x[1])&&(!i||x[0]>rows[i-1][0])),id+' invalid or absent');const last=rows.at(-1);age(last[0],(id==='M2SL'?100:['CPIAUCSL','FEDFUNDS','PPIACO'].includes(id)?70:30)*DAY);assert.equal(meta?.observationDate,last[0]);assert.ok(meta?.source?.startsWith('https://fred.stlouisfed.org/graph/fredgraph.csv?id='+id+'&'));if(['M2SL','CPIAUCSL'].includes(id))assert.ok(rows.some(x=>x[0].slice(0,7)===String(+last[0].slice(0,4)-1)+last[0].slice(4,7)&&x[1]>0),'missing annual base '+id)}return {retrievedAt:j.updatedAt,series:Object.keys(j.series).length,sha256:r.sha256,etag:r.etag,cache:r.cache};}],
 ['news',async()=>{const r=await read('api/crystal/news'),j=r.data;assert.equal(r.worker,'crystal-refresh-v2');age(j.retrievedAt,60*60000);assert.ok(Array.isArray(j.items)&&j.items.some(x=>x.provider==='RSS'&&typeof x.title==='string'&&x.title.length&&/^https:\/\//.test(x.url)&&Number.isFinite(Date.parse(x.publishedAt))&&Date.parse(x.publishedAt)<=now&&now-Date.parse(x.publishedAt)<=3*DAY),'no recent RSS');return {retrievedAt:j.retrievedAt,items:j.items.length,sha256:r.sha256,etag:r.etag,cache:r.cache};}],
 ['manifest',async()=>{const r=await read('PREVIEW.json');return {channel:r.data.channel??null,productionValidated:r.data.productionValidated===true,xConnected:r.data.xConnected===true,sha256:r.sha256};}]
];
const results=await Promise.allSettled(tasks.map(([,fn])=>fn()));
const report={checkedAt:new Date(now).toISOString(),base,checks:results.map((r,i)=>({name:tasks[i][0],status:r.status,...(r.status==='fulfilled'?r.value:{error:String(r.reason)})})),automaticRefreshCertified:false,reason:'One observation cannot prove automatic refresh. Compare successive timestamp/hash pairs against independently verified scheduled source collection and deployment events.'};
console.log('PRODUCTION_REFRESH_PROBE',JSON.stringify(report));
if(results.slice(0,3).some(r=>r.status!=='fulfilled'))process.exitCode=1;
