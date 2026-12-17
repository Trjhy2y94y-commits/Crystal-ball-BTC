// Experimental ALFRED as-of macro study, never used to publish forecasts.
import assert from 'node:assert/strict';
const DAY=86400000, ids=['M2SL','CPIAUCSL','FEDFUNDS'];
const iso=t=>new Date(t).toISOString().slice(0,10);
const month=t=>new Date(t).toISOString().slice(0,7);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
export function parseVintageCSV(csv,id,dates){
 const rows=csv.trim().replace(/^\uFEFF/,'').split(/\r?\n/).map(x=>x.split(',').map(y=>y.replace(/^"|"$/g,'')));
 assert.ok(['observation_date','DATE','date'].includes(rows[0][0]));
 assert.deepEqual(rows[0].slice(1),dates.map(d=>id+'_'+d.replaceAll('-','')),'ALFRED vintage header mismatch');
 return dates.map((asOf,k)=>{
  const valid=rows.slice(1).flatMap(r=>{const t=Date.parse(r[0]),v=Number(r[k+1]);return Number.isFinite(t)&&t<=Date.parse(asOf)&&r[k+1]?.trim()&&Number.isFinite(v)&&v>0?[[r[0],v]]:[]}).sort((a,b)=>a[0].localeCompare(b[0]));
  const last=valid.at(-1);if(!last||Date.parse(asOf)-Date.parse(last[0])>100*DAY)return null;
  const old=valid.find(r=>month(Date.parse(r[0]))===String(+last[0].slice(0,4)-1)+last[0].slice(4,7));
  const value=id==='FEDFUNDS'?last[1]:old?100*Math.log(last[1]/old[1]):null;
  return Number.isFinite(value)?{asOf,observation:last[0],value}:null;
 });
}
export async function macroChallenger(rows,engine,{fetcher=fetch}={}){
 const byTime=new Map(rows.map((r,i)=>[r.t,i])), origins=[];
 for(let i=199;i<rows.length;i++){
  const t=rows[i].t+DAY,d=new Date(t);if(d.getUTCDate()!==1)continue;
  const next=Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,1)-DAY,j=byTime.get(next);
  if(j===undefined)continue;
  origins.push({i,j,asOf:iso(t-2*DAY),entry:iso(t),exit:iso(next+DAY),ret:Math.log(rows[j].c/rows[i].c),technical:engine.features(rows,i).v});
 }
 const data=origins.slice(-72);assert.ok(data.length>=36,'insufficient monthly BTC origins');
 for(const id of ids){for(let i=0;i<data.length;i+=12){
  const chunk=data.slice(i,i+12),dates=chunk.map(x=>x.asOf);
  const url='https://alfred.stlouisfed.org/graph/alfredgraph.csv?id='+chunk.map(()=>id).join(',')+'&vintage_date='+dates.join(',')+'&cosd='+iso(Date.parse(dates[0])-800*DAY)+'&coed='+dates.at(-1);
  const r=await fetcher(url,{signal:AbortSignal.timeout(20000),headers:{Origin:'https://crystal-ball-btc-v72.pages.dev'}});assert.ok(r.ok,'ALFRED HTTP '+r.status);
  const parsed=parseVintageCSV(await r.text(),id,dates);chunk.forEach((x,k)=>{x[id]=parsed[k]});await sleep(3000);
 }}
 const valid=data.filter(x=>ids.every(id=>x[id]));assert.ok(valid.length>=36,'insufficient complete point-in-time macro origins');
 const split=Math.floor(data.length*.7), cutoff=data[split].entry, scales=[.35,.2,.17,.025,.22,.35,.8], ms=[5,3,2];
 let n=0,base=0,tech=0,macro=0;const details=[];
 for(const x of valid.filter(x=>x.entry>=cutoff)){
  const past=valid.filter(y=>y.exit<=x.entry);if(past.length<24)continue;
  const pred=(aug)=>{const near=past.map(y=>({y,d:x.technical.reduce((s,v,k)=>s+((v-y.technical[k])/scales[k])**2,0)+(aug?ids.reduce((s,id,k)=>s+((x[id].value-y[id].value)/ms[k])**2,0):0)})).sort((a,b)=>a.d-b.d).slice(0,12);return (1+near.filter(z=>z.y.ret>0).length)/(near.length+2)};
  const p0=(1+past.filter(y=>y.ret>0).length)/(past.length+2),p1=pred(false),p2=pred(true),y=Number(x.ret>0);
  base+=(p0-y)**2;tech+=(p1-y)**2;macro+=(p2-y)**2;n++;
  details.push({entry:x.entry,exit:x.exit,asOf:x.asOf,entryPrice:rows[x.i].c,exitPrice:rows[x.j].c,macro:Object.fromEntries(ids.map(id=>[id,x[id]])),reference:p0,technical:p1,augmented:p2,outcome:y});
 }
 return {status:'experimental-only',source:'ALFRED point-in-time CSV',origins:data.length,complete:valid.length,split:cutoff,n,reference:n?base/n:null,technical:n?tech/n:null,augmented:n?macro/n:null,details,limitations:['small monthly sample','fixed scales and 12 analogues','one monthly outcome per origin','no trading costs','not calibrated for daily or 12-month forecasts','not eligible for automatic promotion']};
}
