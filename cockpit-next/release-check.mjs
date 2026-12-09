import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const html=readFileSync(new URL('./index.html',import.meta.url),'utf8');
const scripts=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m=>m[1]);
assert.equal(scripts.length,2);
for(const s of scripts)new vm.Script(s);
const context=vm.createContext({});vm.runInContext(scripts[0],context);
const engine=context.CrystalEngine;assert.ok(engine);
const DAY=86400000,origin='https://trjhy2y94y-commits.github.io',now=Date.now(),end=Math.floor(now/DAY)*DAY;
async function get(url,timeout=20000){
 const r=await fetch(url,{headers:{Origin:origin},signal:AbortSignal.timeout(timeout)});
 if(!r.ok)throw Error('HTTP '+r.status+' '+new URL(url).hostname);
 const cors=r.headers.get('access-control-allow-origin');return {data:await r.json(),cors};
}
async function price(){
 const results=await Promise.allSettled([
 get('https://api.exchange.coinbase.com/products/BTC-USD/ticker').then(x=>({source:'Coinbase',value:+x.data.price,time:Date.parse(x.data.time),cors:x.cors})),
 get('https://api.kraken.com/0/public/Ticker?pair=XBTUSD').then(x=>({source:'Kraken',value:+Object.values(x.data.result||{})[0]?.c?.[0],cors:x.cors}))
 ]);
 console.log('SPOT_SOURCE_CHECK',JSON.stringify(results));
 const valid=results.filter(x=>x.status==='fulfilled'&&Number.isFinite(x.value.value)&&x.value.value>0&&(!('time' in x.value)||Number.isFinite(x.value.time)&&Math.abs(Date.now()-x.value.time)<120000));
 assert.equal(valid.length,2,'two independent public sources required');
 return valid[0].value.value;
}
async function model(spot){
 const raw=[],cors=new Set();
 for(let i=0;i<8;i++){
 const a=end-(i+1)*290*DAY,b=end-i*290*DAY;
 const x=await get('https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=86400&start='+encodeURIComponent(new Date(a).toISOString())+'&end='+encodeURIComponent(new Date(b).toISOString()));
 assert.ok(Array.isArray(x.data));cors.add(x.cors);
 raw.push(...x.data.map(k=>({t:+k[0]*1000,l:+k[1],h:+k[2],o:+k[3],c:+k[4],v:+k[5]})));
 }
 const rows=engine.normalize(raw,now),f=engine.model(rows,spot,Date.now());
 assert.ok(rows.length>=750);assert.equal(f.points.length,13);
 assert.ok(f.points.every(p=>Number.isFinite(p.p10)&&p.p10>0&&p.p10<=p.p50&&p.p50<=p.p90));
 console.log('ACTUAL_MODEL_AUDIT',JSON.stringify({history:rows.length,start:new Date(rows[0].t),last:new Date(rows.at(-1).t),cors:[...cors],daily:f.calibration,confluences:f.confluences}));
 assert.ok(f.calibration.n>=100);
 assert.ok(f.calibration.brier<=f.calibration.baseline,'technical model does not beat unconditional historical reference');
}
async function macro(){
 const results=await Promise.allSettled(['M2SL','CPIAUCSL'].map(async id=>{
 const x=await get('https://m2liquidity.js2ptr5kdt.workers.dev/macro/'+id);
 const rows=Array.isArray(x.data)?x.data:x.data[id]||x.data.series?.[id]||x.data.observations;
 assert.ok(Array.isArray(rows)&&rows.length>0,id+' missing in Worker route');
 return {id,cors:x.cors,rows:rows.length};
 }));
 console.log('MACRO_ROUTE_CHECK',JSON.stringify(results.map(x=>x.status==='fulfilled'?x.value:String(x.reason))));
 assert.ok(results.every(x=>x.status==='fulfilled'),'macro routes not usable');
}
async function news(){
 const q=encodeURIComponent('(bitcoin OR cryptocurrency) (Fed OR ETF OR tariff OR regulation OR liquidation)');
 const x=await get('https://api.gdeltproject.org/api/v2/doc/doc?query='+q+'&mode=artlist&format=json&maxrecords=15&timespan=24h&sort=datedesc',30000);
 assert.ok(Array.isArray(x.data.articles));console.log('NEWS_CHECK',JSON.stringify({provider:'GDELT, not X',count:x.data.articles.length,cors:x.cors}));
}
const results=await Promise.allSettled([price().then(model),macro(),news()]);
console.log('RELEASE_CHECKS',JSON.stringify(results.map((x,i)=>({check:['market-model','macro','news'][i],status:x.status,detail:x.status==='rejected'?String(x.reason):null}))));
const releasePassed=results.every(x=>x.status==='fulfilled');

/* Additional real-source diagnostics: longer FRED history and first-party press. */
import {classify,normalizePost,connect,rules} from './x-stream.mjs';
assert.ok(rules.some(r=>r.value.includes('from:eastdakota')));
const now2=Date.now(),testPost=normalizePost({data:{id:'1',text:'Quantum cryptography warning for BTC',created_at:new Date(now2).toISOString(),author_id:'1'},includes:{users:[{id:'1',username:'eastdakota'}]}},now2);
assert.equal(testPost.priority,'review-urgent');assert.equal(testPost.watched,true);assert.equal(testPost.probability,null);
let paidCalls=0;await assert.rejects(connect({fetcher:()=>{paidCalls++}}).next(),/désactivé/);assert.equal(paidCalls,0);

assert.ok(releasePassed,'One or more external checks failed; do not promote');
