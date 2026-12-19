"""Independent check of finished FLACs + manifest from the files themselves."""
import sys,json,numpy as np,soundfile as sf
sys.path.insert(0,'scripts'); from lib import *
root=sys.argv[1]; man=json.load(open(root+'/manifest.json')); SR=44100
rep={}
def rms(x): return np.sqrt(np.mean(x**2)+1e-20)
db=lambda v:20*np.log10(v+1e-12)
def bands(z):
    w=np.hanning(len(z)); P=np.abs(np.fft.rfft(z*w))**2; fr=np.fft.rfftfreq(len(z),1/SR); o=[]
    for fc in 100*2**(np.arange(0,6.4,1/3)):
        m=(fr>=fc/2**(1/6))&(fr<fc*2**(1/6)); o.append(10*np.log10(P[m].sum()+1e-12) if m.sum()>1 else None)
    return np.array([v for v in o if v is not None])
rows=[]
for inst,d in [(k,v) for k,v in man.items() if not k.startswith('_')]:
    for L in d['layers']:
        for z in L['zones']:
            x,sr=sf.read(f"{root}/{z['file']}",dtype='float64'); assert sr==SR and x.ndim==1
            ls,le=round(z['loopStart']*SR),round(z['loopEnd']*SR)
            loop=x[ls:le]; w=882
            lvl=abs(db(rms(x[le-w:le]))-db(rms(x[ls:ls+w])))
            sd=float(np.sqrt(np.mean((bands(x[le-4096:le])-bands(x[ls:ls+4096]))**2)))
            step=abs(x[ls]-x[le-1]); mx=np.abs(np.diff(loop)).max()
            q=len(loop)//5; drift=db(rms(loop[-q:]))-db(rms(loop[:q]))
            # long-run wrap test: 3 loops back to back, max sample jump at seams relative to max in-loop jump
            rows.append(dict(inst=inst,layer=L['name'],file=z['file'],dur=len(x)/SR,loop=(le-ls)/SR,lvl=float(lvl),spec=sd,step_ratio=float(step/mx),drift=float(drift),
                             peak_db=float(db(np.abs(x).max())),loop_rms_db=float(db(rms(loop)))))
json.dump(rows,open(root+'/../verify.json','w'),indent=1)
for inst in [k for k in man if not k.startswith('_')]:
    r=[a for a in rows if a['inst']==inst]
    print(inst,len(r),'files; dur %.2f-%.2f s;'%(min(a['dur'] for a in r),max(a['dur'] for a in r)),'loop %.2f-%.2f s'%(min(a['loop'] for a in r),max(a['loop'] for a in r)))
    for k in('lvl','spec','step_ratio','drift'):
        v=sorted(r,key=lambda a:-abs(a[k]))
        print(' ',k,'median %.2f max %.2f'%(np.median([abs(a[k]) for a in r]),abs(v[0][k])),'worst:',[ (a['layer'],a['file'].split('/')[-1],round(a[k],2)) for a in v[:3]])
    for L in sorted({a['layer'] for a in r}):
        print('  layer',L,'loop rms dB median %.1f'%np.median([a['loop_rms_db'] for a in r if a['layer']==L]),'spread %.1f'%np.ptp([a['loop_rms_db'] for a in r if a['layer']==L]))
