import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const mathsStart = html.indexOf('const ema=');
const mathsEnd = html.indexOf('\n\n/* cache des calculs lourds', mathsStart);
const liqStart = html.indexOf('function buildLiq(');
const liqEnd = html.indexOf('\n\n/* ---', liqStart);
assert.ok(mathsStart >= 0 && mathsEnd > mathsStart && liqStart >= 0 && liqEnd > liqStart,
  'liquidity builder and causal math helpers must remain available');

const DAY = 86400000;
const start = Date.UTC(2020, 0, 1);
const count = 1600;
function series(fn) {
  const out = [];
  for (let i = 0; i < count; i += 7) {
    out.push([new Date(start + i * DAY).toISOString().slice(0, 10), fn(i)]);
  }
  return out;
}
function makeMacro() {
  return {
    WM2NS: series(i => 22000 + i * 0.5 + Math.sin(i / 40) * 300),
    WALCL: series(i => 7000000 + i * 1000 + Math.sin(i / 20) * 50000),
    WTREGEN: series(i => 500000 + i * 50 + Math.sin(i / 15) * 20000),
    RRPONTSYD: series(i => 800000 + i * 200 + Math.sin(i / 30) * 30000),
    ECBASSETSW: series(i => 7000000 + i * 2000 + Math.sin(i / 50) * 70000),
    DEXUSEU: series(i => 1.1 + Math.sin(i / 100) * 0.05)
  };
}
function makeDaily(n) {
  return Array.from({ length: n }, (_, i) => ({
    t: start + i * DAY, o: 30000 + i, h: 30100 + i, l: 29900 + i, c: 30010 + i, v: 1000
  }));
}
function build(macro) {
  const context = { macro, liqCfg: { lag: 70, mode: 'mix' } };
  vm.runInNewContext(
    html.slice(mathsStart, mathsEnd) + '\n' + html.slice(liqStart, liqEnd),
    context
  );
  return context.buildLiq;
}

test('liquidity history is unchanged when BTC candles after the origin are appended', () => {
  const macro = makeMacro(), fn = build(macro), origin = 1400;
  const prefix = fn(makeDaily(origin + 1));
  const full = fn(makeDaily(count));
  assert.ok(Number.isFinite(prefix.liq[origin]), 'fixture must produce a real liquidity value');
  assert.equal(full.liq[origin], prefix.liq[origin]);
});

test('future macro observations cannot rewrite liquidity known at the forecast origin', () => {
  const macro = makeMacro(), origin = 1400, lag = 70, cutoff = start + (origin - lag) * DAY;
  const altered = structuredClone(macro);
  for (const [key, rows] of Object.entries(altered)) {
    for (const row of rows) {
      if (Date.parse(row[0] + 'T00:00:00Z') <= cutoff) continue;
      row[1] = key === 'DEXUSEU' ? row[1] + 0.02 : row[1] * 1.05;
    }
  }
  const daily = makeDaily(origin + 1);
  const expected = build(macro)(daily).liq[origin];
  const actual = build(altered)(daily).liq[origin];
  assert.ok(Number.isFinite(expected), 'fixture must produce a real liquidity value');
  assert.ok(Math.abs(actual - expected) < 1e-10,
    'post-cutoff macro observations must not affect the origin liquidity value');
});

/* External release gate. Runs on the existing public GitHub Actions runner.
 * No credentials, paid endpoints or transactions. HTTP 200 alone is insufficient. */
const liveWorker='https://m2liquidity.js2ptr5kdt.workers.dev';
const liveOrigins=['https://crystal-ball-btc-v72.pages.dev','https://trjhy2y94y-commits.github.io'];
const macroModule=readFileSync(new URL('../macro-us-auto.js',import.meta.url),'utf8');
const parserStart=macroModule.indexOf('const maxAge='),parserEnd=macroModule.indexOf('const retryUntil=');
assert.ok(parserStart>=0&&parserEnd>parserStart,'Macro adapter parser not found');
const liveParser=vm.runInNewContext(macroModule.slice(parserStart,parserEnd)+';({cleanSeries,isRecent})',{});
async function fetchReal(url,origin){
 const response=await fetch(url,{headers:origin?{Origin:origin}:{},signal:AbortSignal.timeout(15000),redirect:'error'});
 assert.ok(response.ok,url+' HTTP '+response.status);
 if(origin){const cors=response.headers.get('access-control-allow-origin');assert.ok(cors==='*'||cors===origin,'CORS blocked: '+url+' for '+origin);}
 return response.json();
}
test('real Worker root and macro routes deliver current usable data with CORS',{timeout:45000,skip:process.env.GITHUB_ACTIONS!=='true'},async()=>{
 const tasks=[];
 for(const origin of liveOrigins){
  tasks.push((async()=>{const j=await fetchReal(liveWorker,origin);
   for(const id of ['WM2NS','WALCL','WTREGEN','RRPONTSYD','ECBASSETSW','DEXUSEU']){
    const series=liveParser.cleanSeries(j[id]??j.series?.[id]??{},id);
    assert.ok(series.length>0,id+' missing or malformed');
    const age=(Date.now()-Date.parse(series.at(-1)[0]))/86400000;
    assert.ok(age>=0&&age<=(id==='WM2NS'?100:id==='DEXUSEU'?14:45),id+' stale: '+series.at(-1)[0]);
    console.log('Worker root',id,'observations',series.length,'last',series.at(-1)[0]);
   }
  })());
  for(const id of ['M2SL','CPIAUCSL'])tasks.push((async()=>{
   const payload=await fetchReal(liveWorker+'/macro/'+id,origin);
   const describe=(v,depth=0)=>{if(depth>2)return typeof v;if(Array.isArray(v))return {type:'array',length:v.length,first:v.length?describe(v[0],depth+1):null};if(v&&typeof v==='object')return Object.fromEntries(Object.keys(v).slice(0,20).map(k=>[k,describe(v[k],depth+1)]));return typeof v;};
   console.log('Macro payload schema',id,JSON.stringify(describe(payload)));
   const series=liveParser.cleanSeries(payload,id);
   assert.ok(series.length>0,id+' missing or malformed');
   assert.ok(liveParser.isRecent(series,id),id+' stale: '+series.at(-1)[0]);
   console.log('Worker route',id,'observations',series.length,'last',series.at(-1)[0]);
  })());
 }
 const results=await Promise.allSettled(tasks);
 const failures=results.filter(x=>x.status==='rejected').map(x=>String(x.reason));
 assert.deepEqual(failures,[],'Live macro checks failed');
});
test('real independent spot sources return positive BTC prices',{timeout:35000,skip:process.env.GITHUB_ACTIONS!=='true'},async()=>{
 const sources=[
  ['Binance','https://api.binance.com/api/v3/ticker/price?symbol=BTCUSDT',j=>Number(j.price)],
  ['Kraken','https://api.kraken.com/0/public/Ticker?pair=XBTUSD',j=>{assert.equal(j.error?.length,0);return Number(Object.values(j.result)[0].c[0]);}],
  ['Coinbase','https://api.exchange.coinbase.com/products/BTC-USD/ticker',j=>Number(j.price)],
  ['MEXC','https://api.mexc.com/api/v3/ticker/price?symbol=BTCUSDT',j=>Number(j.price)]
 ];
 const results=await Promise.all(sources.map(async([name,url,parse])=>{try{
  const price=parse(await fetchReal(url));assert.ok(Number.isFinite(price)&&price>0);console.log(name,'positive spot response');return name;
 }catch(e){console.log(name,'unverified:',String(e));return null;}}));
 assert.ok(results.includes('Kraken'),'Kraken fallback not verified');
 assert.ok(results.filter(Boolean).length>=2,'Fewer than two usable independent sources');
 if(!results.includes('Binance'))console.log('Binance primary is not verified from this runner; this does not establish a service outage.');
});

test('retrieve official FRED observations for a release fallback',{timeout:60000,skip:process.env.GITHUB_ACTIONS!=='true'},async()=>{
 const ids=['M2SL','WALCL','WTREGEN','RRPONTSYD','DGS2','DGS10','CPIAUCSL','PCEPI','DEXUSEU','DTWEXBGS','PPIACO','FEDFUNDS'];
 const now=Date.now();
 const start=new Date(now-400*86400000).toISOString().slice(0,10);
 const series={},units={};
 const results=await Promise.allSettled(ids.map(async id=>{
  const url='https://fred.stlouisfed.org/graph/fredgraph.csv?id='+id+'&cosd='+start;
  const response=await fetch(url,{headers:{Origin:liveOrigins[0]},signal:AbortSignal.timeout(25000)});
  console.log('FRED CSV CORS',id,response.headers.get('access-control-allow-origin')||'absent');
  assert.ok(response.ok,id+' FRED HTTP '+response.status);
  const csv=(await response.text()).trim().split(/\r?\n/);
  assert.equal(csv[0].split(',').at(-1).replace(/"/g,''),id,'Incorrect FRED header');
  const raw=csv.slice(1).map(l=>l.split(','));
  const rows=liveParser.cleanSeries(raw,id);
  assert.ok(rows.length,id+' empty FRED history');
  const last=rows.at(-1), ageDays=Math.floor((now-Date.parse(last[0]))/86400000);
  assert.ok(ageDays>=0&&ageDays<=(['M2SL','CPIAUCSL','PCEPI','PPIACO','FEDFUNDS'].includes(id)?100:30),id+' stale');
  series[id]=rows.slice(-32);units[id]={ageDays,source:url,observationDate:last[0],publicationDate:null};
 }));
 const snapshot={source:'FRED official CSV',updatedAt:new Date().toISOString(),series,units};
 console.log('FRED_FALLBACK_JSON '+JSON.stringify(snapshot));
 const failures=results.filter(x=>x.status==='rejected').map(x=>String(x.reason));
 assert.deepEqual(failures,[],'Official FRED fallback incomplete');
});

test('versioned fallback contains authentic FRED series with independent observation dates',()=>{
 const snapshot=JSON.parse(readFileSync(new URL('../data/macro-us.json',import.meta.url),'utf8'));
 assert.equal(snapshot.source,'FRED official CSV');
 const age=(Date.now()-Date.parse(snapshot.updatedAt))/86400000;
 assert.ok(Number.isFinite(age)&&age>=0&&age<=4,'fallback snapshot expired');
 for(const id of ['M2SL','CPIAUCSL','FEDFUNDS']){
  const rows=liveParser.cleanSeries(snapshot.series[id],id);
  assert.ok(rows.length&&liveParser.isRecent(rows,id),id+' missing or stale fallback');
  assert.equal(snapshot.units[id].observationDate,rows.at(-1)[0]);
  assert.ok(snapshot.units[id].source.startsWith('https://fred.stlouisfed.org/graph/fredgraph.csv?id='+id+'&'));
 }
});
