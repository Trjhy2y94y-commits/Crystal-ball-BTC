// Server-side only. No X request is made unless explicitly activated and bounded.
// Run behind a same-origin HTTPS server that serves data/x-market-pulse.json dynamically.
// Static Pages deployments cannot refresh this file without a running backend.
import {connect} from './x-stream.mjs';
import {writeFile,rename,mkdir} from 'node:fs/promises';
import {dirname,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
export async function runPulse({enabled=false,approvedPaidReads=false,bearer,maxPosts,maxMinutes=15,output='data/x-market-pulse.json',fetcher=globalThis.fetch,now=Date.now}={}){
 if(!enabled||!approvedPaidReads||!bearer||!Number.isInteger(maxPosts)||maxPosts<1||maxPosts>10000||!Number.isFinite(maxMinutes)||maxMinutes<=0||maxMinutes>60)throw Error('X désactivé : accès, budget et limite de session explicites nécessaires');
 const path=resolve(output),tmp=path+'.tmp',controller=new AbortController(),items=[],ids=new Set();let status='connecting',activity=0,count=0,pending=Promise.resolve(),reason='stream-ended';
 await mkdir(dirname(path),{recursive:true});
 const publish=()=>{const t=now(),healthy=status==='connected'&&t-activity<=45000;const payload={provider:'X official filtered stream',status:healthy?'connected':status==='connected'?'stale':status,retrievedAt:new Date(healthy?activity:t).toISOString(),items:items.slice(0,40),reason:healthy?null:reason};pending=pending.then(async()=>{await writeFile(tmp,JSON.stringify(payload),'utf8');await rename(tmp,path)});return pending};
 const deadline=setTimeout(()=>{reason='session-limit';controller.abort()},maxMinutes*60000);
 const heartbeat=setInterval(()=>{if(status==='connected'&&now()-activity>45000){reason='heartbeat-timeout';controller.abort()}void publish().catch(()=>{reason='write-failed';controller.abort()})},10000);
 try{await publish();for await(const post of connect({enabled,approvedPaidReads,bearer,signal:controller.signal,fetcher,onActivity(){activity=now();status='connected'}})){if(ids.has(post.id))continue;ids.add(post.id);count++;items.unshift(post);if(items.length>40)items.pop();await publish();if(count>=maxPosts){reason='local-post-limit';controller.abort();break}}}
 catch(e){if(!controller.signal.aborted)reason='stream-error';}
 finally{clearInterval(heartbeat);clearTimeout(deadline);status='disconnected';await publish()}
 return {count,reason};
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
 // No secrets in command line, log output or frontend. X's own credit cap is required.
 runPulse({enabled:process.env.CRYSTAL_X_ENABLED==='true',approvedPaidReads:process.env.CRYSTAL_X_PAID_READS_APPROVED==='true',bearer:process.env.X_BEARER_TOKEN,maxPosts:Number(process.env.CRYSTAL_X_MAX_POSTS),maxMinutes:Number(process.env.CRYSTAL_X_MAX_MINUTES||15),output:process.env.CRYSTAL_X_OUTPUT||'data/x-market-pulse.json'}).then(x=>console.log(JSON.stringify(x))).catch(e=>{console.error(e.message);process.exitCode=1});
}
