// Optional server-side X Filtered Stream adapter. No calls by default.
// Do not place a token in the frontend or enable without approved X credits.
export const watchAccounts=['eastdakota','Cloudflare','elonmusk','federalreserve','ecb','SECGov','CISAgov','NSAGov','Whale_Alert','lookonchain','CoinGlass_com','ArkhamIntel','BlackRock','Reuters','business'];
export const rules=[{tag:'watched-sources',value:'('+watchAccounts.map(u=>'from:'+u).join(' OR ')+') -is:retweet'},{tag:'crypto-systemic',value:'(bitcoin OR BTC OR cryptocurrency OR crypto OR blockchain) (quantum OR cryptography OR secp256k1 OR "post-quantum" OR encryption OR exploit OR hack OR liquidation OR ETF OR tariff OR sanctions OR "rate cut") -is:retweet'}];
export function classify(text){
 const s=String(text||'');
 const topics=[[/quantum|cryptograph|secp256k1|encryption|chiffrement|quantique|\bRSA\b|\bECC\b/i,'Sécurité cryptographique'],[/exploit|hack|breach|piratage/i,'Incident de sécurité'],[/\bFed\b|FOMC|rate cut|interest rates|inflation|\bCPI\b|\bECB\b/i,'Macro / taux'],[/\bETF\b|outflows?|inflows?/i,'Flux institutionnels'],[/tariff|sanction|war|geopolit|droits de douane/i,'Géopolitique'],[/liquidation|margin call/i,'Dérivés'],[/regulation|\bSEC\b|regulatory/i,'Réglementation']].filter(([re])=>re.test(s)).map(([,name])=>name);
 return {topics,priority:topics.includes('Sécurité cryptographique')||topics.includes('Incident de sécurité')?'review-urgent':topics.length?'review':'monitor',verification:'unverified',direction:null,probability:null};
}
export function normalizePost(message,now=Date.now()){
 const p=message?.data;if(!p||!/^\d{1,25}$/.test(p.id||'')||typeof p.text!=='string')return null;
 const published=Date.parse(p.created_at);if(!Number.isFinite(published)||published>now+5000||now-published>86400000)return null;
 const user=message.includes?.users?.find(u=>u.id===p.author_id),handle=typeof user?.username==='string'&&/^[A-Za-z0-9_]{1,15}$/.test(user.username)?user.username:null;
 return {id:p.id,source:'X',handle,watched:!!handle&&watchAccounts.some(a=>a.toLowerCase()===handle.toLowerCase()),text:p.text.slice(0,10000),url:'https://x.com/i/status/'+p.id,publishedAt:new Date(published).toISOString(),receivedAt:new Date(now).toISOString(),...classify(p.text)};
}
// A hosting process may call this once with explicitly approved credentials.
// Rule installation is separate, never done implicitly. No browser token.
export async function* connect({enabled=false,approvedPaidReads=false,bearer,signal,fetcher=globalThis.fetch,onActivity=()=>{}}={}){
 if(!enabled||!approvedPaidReads||!bearer)throw Error('X désactivé : accès et budget explicites nécessaires');
 const r=await fetcher('https://api.x.com/2/tweets/search/stream?tweet.fields=created_at,author_id&expansions=author_id&user.fields=username',{headers:{Authorization:'Bearer '+bearer},signal});
 if(!r.ok||!r.body)throw Error('X HTTP '+r.status);
 onActivity();const reader=r.body.getReader(),decoder=new TextDecoder();let buffer='';const seen=new Set();
 try{while(true){const {value,done}=await reader.read();if(done)break;onActivity();buffer+=decoder.decode(value,{stream:true});if(buffer.length>1000000)throw Error('X frame too large');let i;while((i=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,i).trim();buffer=buffer.slice(i+1);if(!line)continue;let msg;try{msg=JSON.parse(line)}catch{continue}const p=normalizePost(msg);if(p&&!seen.has(p.id)){seen.add(p.id);if(seen.size>10000)seen.delete(seen.values().next().value);yield p}}}}finally{await reader.cancel().catch(()=>{});reader.releaseLock()}
}
