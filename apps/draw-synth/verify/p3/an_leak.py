import json,statistics as st
d=json.loads(json.load(open("/tmp/claude-1000/-home-worzpro-Desktop-dev-personal-my-wiki/21b81b74-ddc8-410c-b312-9744facce0f6/scratchpad/p3/leak_samples.json"))); s=d['s']
t=[x['t'] for x in s]; h=[x['heap']/1e6 for x in s]
res=[x['results'] for x in s]; act=[i for i in range(1,len(s)) if res[i]>res[i-1]]; a0,a1=act[0],act[-1]
print('samples',len(s),'active',t[a0],'-',t[a1],'=',t[a1]-t[a0],'s')
mins=[];ts=[]
for a in range(int(t[a0]),int(t[a1])-10,15):
    w=[h[i] for i in range(len(s)) if a<=t[i]<a+15]; mins.append(min(w)); ts.append(a+7.5); print('win',a,'heap MB min %.1f max %.1f'%(min(w),max(w)))
n=len(ts); mx=sum(ts)/n; my=sum(mins)/n; sl=sum((x-mx)*(y-my) for x,y in zip(ts,mins))/sum((x-mx)**2 for x in ts); print('slope of window minima MB/s %.4f -> over 120 s %.2f MB'%(sl,sl*120))
sn=[s[i]['sounding']-s[i]['expected'] for i in range(a0,a1)]; print('sounding-expected mean %.2f min %d max %d; max sounding %d'%(sum(sn)/len(sn),min(sn),max(sn),max(x['sounding'] for x in s)))
print('histogram diff',{k:sn.count(k) for k in sorted(set(sn))})
f=s[-1]; print('final',f)
for k in ['ended','replInfo','pending','stored','stolen','late','nodes','conn','disc']: print(k,'max',max(x[k] for x in s))
rf=sorted(d['raf']); print('rAF n',len(rf),'median %.1f p99 %.1f max %.1f >50ms: %d >100ms: %d'%(rf[len(rf)//2],rf[int(len(rf)*.99)],rf[-1],sum(1 for v in rf if v>50),sum(1 for v in rf if v>100)))
print('replacements total',f['recv'],'rate over active %.1f/s'%((f['recv']-s[a0]['recv'])/(t[a1]-t[a0])))
print('created',f['created'],'freed',f['freed'],'applied==recv',f['applied']==f['recv'],'dropped',f['dropped'])
# ctx clock vs perf drift
dr=[(x['perf']-s[0]['perf'])/1000-(x['ctxTime']-s[0]['ctxTime']) for x in s]; print('wall - audio clock drift over run: %.4f s (max abs %.4f)'%(dr[-1],max(abs(v) for v in dr)))
