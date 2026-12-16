"""Public source snapshot collector, no keys or paid endpoints. Run server-side only."""
import csv, io, json, math, datetime as dt, urllib.request, urllib.parse, xml.etree.ElementTree as ET
import argparse, pathlib, os, time, subprocess
from email.utils import parsedate_to_datetime
from concurrent.futures import ThreadPoolExecutor
UTC=dt.timezone.utc
now=dt.datetime.now(UTC)
def download_once(url):
    req=urllib.request.Request(url,headers={"User-Agent":"CrystalBallCrypto public-data validator (read only)","Accept":"*/*"})
    with urllib.request.urlopen(req,timeout=30) as res:
        data=res.read(2500001)
        if len(data)>2500000: raise ValueError("response too large")
        return data
def download(url):
    for attempt in range(2):
        try: return download_once(url)
        except (OSError, TimeoutError):
            if attempt: raise
            time.sleep(2)
ids=['M2SL','CPIAUCSL','PCEPI','FEDFUNDS','PPIACO','WALCL','WTREGEN','RRPONTSYD','DGS2','DGS10','DEXUSEU','DTWEXBGS']
monthly=set(ids[:5])
market_ids=['SP500','NASDAQCOM','DCOILWTICO','DCOILBRENTEU','VIXCLS']
ids+=market_ids
# PCE may lag the official publication calendar; never present stale PCE as current.
required=set(ids)-{'PCEPI',*market_ids}
def fred(id):
    url='https://fred.stlouisfed.org/graph/fredgraph.csv?id='+id+'&cosd='+(now.date()-dt.timedelta(days=800)).isoformat()
    # Same URL, Origin and Node fetch transport as the successful live CI test.
    js="""const r=await fetch(process.argv[1],{headers:{Origin:'https://crystal-ball-btc-v72.pages.dev'},signal:AbortSignal.timeout(25000)});if(!r.ok)throw Error('FRED HTTP '+r.status);process.stdout.write(await r.text());"""
    raw=subprocess.check_output(['node','--input-type=module','-e',js,url],timeout=30)
    if len(raw)>2500000:raise ValueError('response too large')
    rows=list(csv.reader(io.StringIO(raw.decode('utf-8-sig'))))
    if not rows or rows[0][-1]!=id:raise ValueError('wrong FRED series')
    out={}
    for row in rows[1:]:
        try:
            t=dt.date.fromisoformat(row[0]); n=float(row[1])
            if t<=now.date() and math.isfinite(n):out[t.isoformat()]=n
        except (ValueError,IndexError):continue
    values=sorted(out.items())[-(36 if id in monthly else 60):]
    if not values:raise ValueError('empty FRED series')
    last=dt.date.fromisoformat(values[-1][0])
    if (now.date()-last).days>(100 if id=='M2SL' else 70 if id in monthly else 30):raise ValueError('stale series')
    if id in ['M2SL','CPIAUCSL'] and not any(d[:7]==str(last.year-1)+last.isoformat()[4:7] for d,_ in values):raise ValueError('missing year-on-year denominator')
    return id,values,{'source':url,'observationDate':last.isoformat(),'publicationDate':None,'retrievalMode':'Node fetch'}

feeds={'Fed':'https://www.federalreserve.gov/feeds/press_monetary.xml','SEC':'https://www.sec.gov/news/pressreleases.rss','Cloudflare':'https://blog.cloudflare.com/rss/','Decrypt':'https://decrypt.co/feed','Cointelegraph':'https://cointelegraph.com/rss'}
def rss(pair):
    source,url=pair
    root=ET.fromstring(download(url))
    out=[]
    for item in root.iter():
        if item.tag.split('}')[-1] not in ('item','entry'):continue
        fields={v.tag.split('}')[-1]:(v.text or v.attrib.get('href','')) for v in item}
        title=fields.get('title','').strip()
        link=fields.get('link','').strip()
        stamp=fields.get('pubDate') or fields.get('published') or fields.get('updated') or fields.get('date')
        if not title or not link.startswith('https://') or not stamp:continue
        try:
            try: t=parsedate_to_datetime(stamp)
            except ValueError:t=dt.datetime.fromisoformat(stamp.replace('Z','+00:00'))
            if t.tzinfo is None:continue
            t=t.astimezone(UTC)
            if t>now or now-t>dt.timedelta(days=7):continue
        except (ValueError,TypeError):continue
        out.append({'title':title[:400],'url':link,'publishedAt':t.isoformat(),'source':source,'provider':'RSS'})
    return source,sorted(out,key=lambda a:a['publishedAt'],reverse=True)[:12]
series={};units={};items=[];status={}
with ThreadPoolExecutor(max_workers=4) as macro_pool, ThreadPoolExecutor(max_workers=3) as press_pool:
    press_jobs=[(i,press_pool.submit(rss,(i,u))) for i,u in feeds.items()]
    jobs=[(i,macro_pool.submit(fred,i)) for i in ids]+press_jobs
    for label,job in jobs:
        try:
            v=job.result()
            if label in ids:
                k,rows,meta=v;series[k]=rows;units[k]=meta;status[label]={'ok':True,'observations':len(rows)}
            else:
                k,rows=v;items.extend(rows);status[k]={'ok':True,'items':len(rows)}
        except Exception as e:status[label]={'ok':False,'error':str(e)[:150]}
print('SOURCE_STATUS '+json.dumps(status,separators=(',',':'),ensure_ascii=False))
print('PUBLIC_MACRO_SNAPSHOT '+json.dumps({'source':'FRED official CSV','updatedAt':now.isoformat(),'series':series,'units':units,'missing':{k:status[k] for k in ids if k not in series}},separators=(',',':')))
print('PUBLIC_NEWS_SNAPSHOT '+json.dumps({'retrievedAt':now.isoformat(),'items':sorted(items,key=lambda a:a['publishedAt'],reverse=True)[:30],'sources':{k:v for k,v in status.items() if k in feeds}},separators=(',',':'),ensure_ascii=False))
parser=argparse.ArgumentParser();parser.add_argument('--output-dir',type=pathlib.Path);args=parser.parse_args()
if args.output_dir:
    args.output_dir.mkdir(parents=True,exist_ok=True)
    snapshots={'macro-us.json':{'source':'FRED official CSV','updatedAt':now.isoformat(),'series':series,'units':units},'market-news.json':{'retrievedAt':now.isoformat(),'items':sorted(items,key=lambda a:a['publishedAt'],reverse=True)[:30],'sources':{k:v for k,v in status.items() if k in feeds}}}
    for name,payload in snapshots.items():
        if name=='macro-us.json' and not required.issubset(series):continue
        if name=='market-news.json' and not items:continue
        target=args.output_dir/name;tmp=target.with_suffix('.tmp');tmp.write_text(json.dumps(payload,ensure_ascii=False),encoding='utf-8');os.replace(tmp,target)

if not required.issubset(series) or not items:raise SystemExit(1)
