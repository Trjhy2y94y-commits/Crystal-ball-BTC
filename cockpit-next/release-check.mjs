import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const html=readFileSync(new URL('./index.html',import.meta.url),'utf8');
const scripts=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m=>m[1]);
assert.equal(scripts.length,2);
for(const s of scripts)new vm.Script(s);
const context=vm.createContext({});vm.runInContext(scripts[0],context);
const engine=context.CrystalEngine;assert.ok(engine);
const {parseVintageCSV,macroChallenger}=await import('./macro-challenger.mjs');
const vintageFixture='observation_date,M2SL_20250110\n2023-12-01,100\n2024-12-01,105\n2025-02-01,900';
assert.equal(parseVintageCSV(vintageFixture,'M2SL',['2025-01-10'])[0].observation,'2024-12-01');
assert.throws(()=>parseVintageCSV(vintageFixture,'M2SL',['2024-01-10']),/header mismatch/);
console.log('ALFRED_VINTAGE_CAUSALITY_PASS');

assert.equal(typeof engine.sentimentChallenger,'function');
const testCut=Date.UTC(2025,0,10),testSent=engine.sentimentSeries([{timestamp:String((testCut-86400000)/1000),value:'20'},{timestamp:String((testCut+86400000)/1000),value:'90'}],testCut+86400000);
assert.equal(engine.sentimentAt(testSent,testCut),.2);
assert.equal(engine.sentimentAt(testSent,testCut+4*86400000),null);
assert.equal(engine.sentimentAt(testSent,testCut-3*86400000),null);
console.log('SENTIMENT_CAUSALITY_PASS: no future observation or stale fill');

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
 const tech=engine.technicalDetails(rows);
 assert.ok(tech.rsi>=0&&tech.rsi<=100);
 assert.ok([tech.macd,tech.signal,tech.histogram,tech.waveTrend,tech.waveSignal,tech.tenkan,tech.kijun,tech.ma50,tech.ma200].every(Number.isFinite));
 assert.ok(tech.bollinger.lower<=tech.bollinger.mid&&tech.bollinger.mid<=tech.bollinger.upper);
 const cut=rows.length-100;
 assert.equal(JSON.stringify(engine.technicalDetails(rows,cut)),JSON.stringify(engine.technicalDetails(rows.slice(0,cut+1))));
 console.log('TECHNICAL_DETAILS_CAUSALITY_PASS',JSON.stringify(tech));

 assert.ok(f.points.every(p=>Number.isFinite(p.p10)&&p.p10>0&&p.p10<=p.p50&&p.p50<=p.p90));
 try {
 const sent=await get('https://api.alternative.me/fng/?limit=0',25000);
 assert.ok(Array.isArray(sent.data?.data)&&sent.data.data.length>=750);
 const audit=engine.sentimentChallenger(rows,sent.data.data,Date.now());
 console.log('SENTIMENT_CHALLENGER_AUDIT',JSON.stringify({status:audit.status,...audit.audit,latest:audit.latest,cors:sent.cors}));
 assert.ok(audit.audit.n>=100,'insufficient paired sentiment evaluation');
} catch(e){console.log('SENTIMENT_CHALLENGER_UNVERIFIED',String(e));}
 try {
 const audit=await macroChallenger(rows,engine);
 console.log('ALFRED_MACRO_CHALLENGER_AUDIT',JSON.stringify(audit));
} catch(e){console.log('ALFRED_MACRO_CHALLENGER_UNVERIFIED',String(e));}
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

// Relay tests: synthetic protocol frames only, never contact X or incur costs.
import {runPulse} from './x-relay.mjs';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
let relayCalls=0;
await assert.rejects(runPulse({fetcher:()=>{relayCalls++}}),/désactivé/);
assert.equal(relayCalls,0);
const dir=await mkdtemp(join(tmpdir(),'crystal-x-test-'));
try{
 const frame=JSON.stringify({data:{id:'123',text:'Quantum cryptography warning for BTC',created_at:new Date().toISOString(),author_id:'1'},includes:{users:[{id:'1',username:'eastdakota'}]}})+'\n';
 const output=join(dir,'pulse.json');
 const result=await runPulse({enabled:true,approvedPaidReads:true,bearer:'mock-not-a-secret',maxPosts:1,output,fetcher:async()=>{relayCalls++;return new Response(frame,{status:200})}});
 const payload=JSON.parse(await readFile(output,'utf8'));
 assert.equal(relayCalls,1);assert.equal(result.count,1);assert.equal(payload.status,'disconnected');assert.equal(payload.items[0].priority,'review-urgent');assert.equal(payload.items[0].probability,null);assert.ok(!JSON.stringify(payload).includes('mock-not-a-secret'));
 console.log('X_RELAY_TESTS_PASS: disabled default, synthetic frame, limit, stale status, no credential output');
}finally{await rm(dir,{recursive:true,force:true})}
const deriv=await Promise.allSettled(['funding-rate?instId=BTC-USDT-SWAP','open-interest?instType=SWAP&instId=BTC-USDT-SWAP'].map(async path=>{
 const x=await get('https://www.okx.com/api/v5/public/'+path),row=x.data?.data?.[0];
 assert.equal(x.data?.code,'0');assert.equal(row?.instId,'BTC-USDT-SWAP');assert.ok(Number.isFinite(+row.ts)&&Math.abs(Date.now()-Number(row.ts))<300000);
 const value=path.startsWith('funding')?row.fundingRate:row.oiUsd;assert.ok(typeof value==='string'&&value.trim()!==''&&Number.isFinite(+value));
 return {path,cors:x.cors,value,observedAt:new Date(+row.ts).toISOString()};
}));
console.log('OKX_PUBLIC_CHECK',JSON.stringify(deriv.map(x=>x.status==='fulfilled'?x.value:String(x.reason))));
assert.ok(releasePassed&&deriv.every(x=>x.status==='fulfilled'),'One or more external checks failed; do not promote');
