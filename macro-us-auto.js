/* Read only validated, generated FRED US macro data. No invented Global M2. */
(()=>{'use strict';const IDS=['M2SL','WALCL','WTREGEN','RRPONTSYD','DGS2','DGS10','CPIAUCSL','PCEPI','DEXUSEU','DTWEXBGS','FEDFUNDS','PPIACO'];const LABELS={M2SL:'M2 US',WALCL:'Bilan Fed',WTREGEN:'Compte Trésor',RRPONTSYD:'Reverse repo',DGS2:'Taux US 2 ans',DGS10:'Taux US 10 ans',CPIAUCSL:'CPI',PCEPI:'PCE prix',DEXUSEU:'EUR/USD',DTWEXBGS:'Dollar pondéré (≠ DXY)',FEDFUNDS:'Taux Fed effectif',PPIACO:'PPI tous produits (≠ demande finale)'};
function mount(){const host=document.getElementById('cbMacroHealth');if(!host||document.getElementById('cbFredAuto'))return;const box=document.createElement('section');box.id='cbFredAuto';box.style.cssText='margin-top:12px;padding:12px;border:1px solid #397eae88;border-radius:10px;background:#071b2b;color:#e0f2ff';box.innerHTML='<strong style="color:#f5cf85">MACRO US · ALIMENTATION AUTOMATIQUE FRED</strong><p id="cbFredStatus" role="status">Chargement des séries publiées…</p><div id="cbFredRows"></div><button type="button" id="cbFredRefresh">Actualiser</button><p style="font-size:11px;color:#ffc38e">M2 américaine ≠ Global M2. Dollar pondéré ≠ indice DXY. Séries officielles avec retard de publication.</p>';host.append(box);box.querySelector('#cbFredRefresh').addEventListener('click',load);load();setInterval(()=>{if(!document.hidden)load()},60000);document.addEventListener('visibilitychange',()=>{if(!document.hidden)load()})}
const WORKER='https://m2liquidity.js2ptr5kdt.workers.dev';
const maxAge=id=>id==='M2SL'?100:['CPIAUCSL','PCEPI','PPIACO','FEDFUNDS'].includes(id)?70:30;
function cleanSeries(raw,id,now=Date.now()){
 if(!raw||raw.error||(raw.series_id&&raw.series_id!==id)||(raw.seriesId&&raw.seriesId!==id))return [];
 const source=Array.isArray(raw)?raw:raw[id]??raw.series?.[id]??raw.observations??raw.data;
 if(!Array.isArray(source))return [];
 const byDate=new Map();
 for(const x of source){
  const date=Array.isArray(x)?x[0]:x?.date;
  const rawValue=Array.isArray(x)?x[1]:x?.value;
  const value=typeof rawValue==='number'?rawValue:typeof rawValue==='string'&&/^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(rawValue.trim())?Number(rawValue):NaN;
  if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date))continue;
  const t=Date.parse(date);if(!Number.isFinite(t)||new Date(t).toISOString().slice(0,10)!==date||t>now||!Number.isFinite(value))continue;
  byDate.set(date,value);
 }
 return [...byDate.entries()].sort((a,b)=>a[0].localeCompare(b[0]));
}
function isRecent(rows,id,now=Date.now()){const last=rows?.at(-1);const age=last?(now-Date.parse(last[0]))/864e5:NaN;return Number.isFinite(age)&&age>=0&&age<=maxAge(id);}
const retryUntil=new Map();
async function requestJSON(url){
 if((retryUntil.get(url)||0)>Date.now())throw Error('Temporisation API');
 const ctl=new AbortController(),timer=setTimeout(()=>ctl.abort(),12000);
 try{const response=await fetch(url,{signal:ctl.signal,cache:'no-store'});
  if(!response.ok){if([429,502,503,504,404].includes(response.status)){const raw=response.headers.get('Retry-After'),seconds=raw===null?NaN:Number(raw),date=raw===null?NaN:Date.parse(raw);const delay=Number.isFinite(seconds)?seconds*1000:Number.isFinite(date)?date-Date.now():response.status===404?900000:120000;retryUntil.set(url,Date.now()+Math.max(60000,delay));}throw Error('HTTP '+response.status);}
  const j=await response.json();if(!j||j.error)throw Error('Réponse JSON invalide');return j;
 }finally{clearTimeout(timer)}
}
async function workerSnapshot(){
 const now=Date.now(),series={},units={},errors=[];
 const put=(id,raw,source,retrievedAt)=>{const a=cleanSeries(raw,id,now);if(!a.length)return;const previous=series[id];if(previous&&previous.at(-1)[0]>=a.at(-1)[0])return;series[id]=a;units[id]={ageDays:Math.floor((now-Date.parse(a.at(-1)[0]))/864e5),source,retrievedAt,observationDate:a.at(-1)[0],publicationDate:null};};
 try{const root=await requestJSON(WORKER);for(const id of IDS)put(id,root[id]??root.series?.[id]??{},WORKER,new Date().toISOString());}catch(e){errors.push('Worker racine : '+e.message)}
 await Promise.all(['M2SL','CPIAUCSL'].filter(id=>!isRecent(series[id],id,now)).map(async id=>{const url=WORKER+'/macro/'+id;try{put(id,await requestJSON(url),url,new Date().toISOString())}catch(e){errors.push(id+' : '+e.message)}}));
 if(IDS.some(id=>!isRecent(series[id],id,now))){try{const url='./data/macro-us.json';const j=await requestJSON(url);const age=(now-Date.parse(j.updatedAt))/864e5;if(!j.series||!Number.isFinite(age)||age<0||age>4)throw Error('Secours absent ou périmé');for(const id of IDS)put(id,j.series[id]??{},j.units?.[id]?.source||'Secours FRED · '+url,j.updatedAt)}catch(e){errors.push('Secours : '+e.message)}}
 if(!Object.keys(series).length)throw Error(errors.join(' / ')||'Aucune série reconnue');
 return {series,units,updatedAt:new Date().toISOString(),source:'Cloudflare/FRED · sources par série',errors};
}
let generation=0,busy=false;async function load(){if(busy)return;const request=++generation;const status=document.getElementById('cbFredStatus'),rows=document.getElementById('cbFredRows');if(!status||!rows)return;busy=true;rows.replaceChildren();status.textContent='Vérification des données publiées…';try{const j=await workerSnapshot();if(request!==generation)return;if(!j.series||!j.updatedAt)throw Error('Format incorrect');const age=(Date.now()-Date.parse(j.updatedAt))/864e5;if(!Number.isFinite(age)||age>4||age<-.5)throw Error('Fichier trop ancien');let ok=0;for(const id of IDS){const arr=j.series[id],meta=j.units?.[id],last=Array.isArray(arr)?arr.at(-1):null;const row=document.createElement('div');row.style.cssText='display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;border-bottom:1px solid #ffffff19;padding:4px 0';const name=document.createElement('span'),value=document.createElement('span');name.textContent=LABELS[id];if(Array.isArray(last)&&typeof last[1]==='number'&&Number.isFinite(last[1])&&Number.isFinite(Date.parse(last[0]))&&Date.parse(last[0])<=Date.now()&&meta&&Number.isFinite(meta.ageDays)&&meta.ageDays>=0&&meta.ageDays<=maxAge(id)){value.textContent=last[1].toLocaleString('fr-FR')+' · observation '+last[0];value.title=(meta.source||'Source inconnue')+' | Récupération : '+(meta.retrievedAt||'inconnue')+' | Publication : non fournie';value.style.color='#a9e7c2';ok++}else{value.textContent='Indisponible / périmé';value.style.color='#ffb38c'}row.append(name,value);rows.append(row)}status.textContent=(j.source||'FRED fichier')+' · '+ok+'/'+IDS.length+' séries disponibles · contrôle '+new Date(j.updatedAt).toLocaleString('fr-FR')+(j.errors?.length?' · sources partielles':'');const validated=Object.fromEntries(IDS.filter(id=>{const last=j.series[id]?.at(-1),age=last?(Date.now()-Date.parse(last[0]))/864e5:NaN;return Array.isArray(last)&&typeof last[1]==='number'&&Number.isFinite(last[1])&&Number.isFinite(age)&&age>=0&&age<=maxAge(id)}).map(id=>[id,j.series[id]]));window.dispatchEvent(new CustomEvent('crystal-us-macro-ready',{detail:{data:{...j,series:validated},coverage:Object.keys(validated).length}}))}catch(e){if(request!==generation)return;status.textContent='Macro US indisponible : '+String(e.message||e);window.dispatchEvent(new CustomEvent('crystal-us-macro-unavailable'))}finally{busy=false}}function init(){const o=new MutationObserver(()=>{if(document.getElementById('cbMacroHealth')){o.disconnect();mount()}});o.observe(document.documentElement,{childList:true,subtree:true});mount()}if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init()})();