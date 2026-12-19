"""Prepare looped FLAC samples. usage: uv run --python 3.12 python process.py <src_dir> <out_dir> <inst>

clarinet, trumpet: VSCO-2-CE wavs (<src_dir>/*.wav, named like DCClar_susLong_D2_v1_rr1_sum.wav), several dynamics.
flute, violin, viola, cello, choir: the held FluidR3 notes of render_fluid.py (<src_dir>/<midi>.wav), one layer, and every
note is only levelled against the other notes of its instrument (the instrument keeps the level FluidR3 gave it).
Both go through the same steps: trim the lead-in, measure the pitch, search a loop of whole cycles whose two ends match
in level, spectrum and phase, bake a 40 ms crossfade, write 16-bit mono FLAC and <out_dir>/<inst>_meta.json.
"""
import sys,glob,re,json,os,numpy as np,soundfile as sf
from scipy.signal import butter,sosfiltfilt
sys.path.insert(0,os.path.dirname(__file__)); from lib import *
SR=44100; XF=int(0.040*SR); TAIL=0.30; FADE=0.20
src,out,inst=sys.argv[1:4]
FLUID=('flute','violin','viola','cello','choir')
# the velocity ranges written here only name the layers in the meta file; build_manifest.py sets the ones the app uses
LAYERS={'clarinet':{'1':('soft',0.0,0.34),'2':('medium',0.34,0.67),'3':('loud',0.67,1.0)},
        'trumpet':{'1':('soft',0.0,0.6),'3':('loud',0.6,1.0)},
        **{k:{'1':('main',0.0,1.0)} for k in FLUID}}[inst]
def label_midi(n): return name_to_midi(n)-12  # VSCO labels C3=60 -> name_to_midi uses C4=60, so label octave maps +1
def lab(n):
    if n.isdigit(): return int(n)  # a FluidR3 note is named by its MIDI number
    m=re.match(r'([A-G])(#?)(\d)',n); return NOTE[m[1]]+(m[2]=='#')+12*(int(m[3])+2)
def rms(x): return np.sqrt(np.mean(x**2)+1e-20)
def db(v): return 20*np.log10(v+1e-12)
def xzero(y):
    return np.where((y[:-1]<=0)&(y[1:]>0))[0]+1
def spec_diff(a,b):
    """RMS difference (dB) of 1/3-octave band levels, 100 Hz..8 kHz."""
    w=np.hanning(len(a)); P=lambda z: np.abs(np.fft.rfft(z*w))**2
    A,B=P(a),P(b); fr=np.fft.rfftfreq(len(a),1/SR)
    d=[]
    for fc in 100*2**(np.arange(0,6.4,1/3)):
        m=(fr>=fc/2**(1/6))&(fr<fc*2**(1/6))
        if m.sum()<2: continue
        d.append(10*np.log10((A[m].sum()+1e-12)/(B[m].sum()+1e-12)))
    return float(np.sqrt(np.mean(np.square(d))))
files={}
for f in glob.glob(src+'/*.wav'):
    if inst in FLUID: files[('1',os.path.basename(f)[:-4])]=f; continue
    m=re.search(r'_([A-G]#?\d)_v(\d)_',f); 
    if m and m[2] in LAYERS: files[(m[2],m[1])]=f
res=[]
for (v,nm),f in sorted(files.items(),key=lambda kv:(kv[0][0],lab(kv[0][1]))):
    s,sr=sf.read(f,dtype='float64'); assert sr==SR
    corr=float(np.corrcoef(s[:,0],s[:,1])[0,1]) if s.ndim>1 else 1.0
    x=s.mean(1) if s.ndim>1 else s
    lm=lab(nm); f0n=440*2**((lm-69)/12)
    fmin,fmax=f0n*0.8,f0n*1.25
    # onset: first 5ms frame whose rms is within 40 dB of the 1..4 s rms
    ref=rms(x[int(1*SR):int(4*SR)]); fr=int(0.005*SR)
    env=np.array([rms(x[i:i+fr]) for i in range(0,len(x)-fr,fr)])
    on=int(np.argmax(env>ref*10**(-40/20)))*fr
    start=max(0,on-int(0.005*SR))
    x=x[start:]; n=len(x)
    # local f0 for period
    tr=f0_track(x,SR,fmin,fmax,t0=0.5,t1=min(n/SR-0.4,3.0))
    f0=float(np.median(tr[:,1])); T=SR/f0
    # fundamental-band signal for zero crossings
    sos=butter(2,[f0*0.6,f0*1.6],btype='band',fs=SR,output='sos'); y=sosfiltfilt(sos,x)
    zc=xzero(y)
    lsmin=int(0.45*SR); lsmax=int(1.2*SR); lemax=int(min(2.65,n/SR-TAIL-0.05)*SR)
    cand_ls=zc[(zc>=lsmin)&(zc<=lsmax)][::max(1,int(len(zc[(zc>=lsmin)&(zc<=lsmax)])//(80 if inst in FLUID else 40)))]
    win=int(0.040*SR); best=None
    LSTEP=0.025 if inst in FLUID else 0.1  # FluidR3 notes carry a slow amplitude wobble; a finer length grid lets the loop span whole wobbles
    for ls in cand_ls:
        for L in np.arange(0.7,1.6,LSTEP)*SR:
            N=max(1,round(L/T)); le0=ls+N*T
            for le in zc[(zc>le0-0.6*T)&(zc<le0+0.6*T)]:
                if le>lemax or le-ls<0.6*SR: continue
                a=x[ls-win:ls]; b=x[le-win:le]
                rho=float(np.dot(a,b)/np.sqrt(np.dot(a,a)*np.dot(b,b)+1e-20))
                dl=abs(db(rms(a))-db(rms(b)))
                loop=x[ls:le]; q=len(loop)//5
                drift=abs(db(rms(loop[-q:]))-db(rms(loop[:q])))
                sd=spec_diff(x[ls-2048:ls],x[le-2048:le])
                cost=10*(1-rho)+1.0*dl+0.5*drift+0.15*sd-1.0*min((le-ls)/SR,1.2)
                if best is None or cost<best[0]: best=(cost,int(ls),int(le),rho)
    cost,ls,le,rho0=best
    # bake equal-power crossfade, power-compensated for correlation
    seg_out=x[le-XF:le].copy(); seg_in=x[ls-XF:ls]
    th=np.linspace(0,np.pi/2,XF,endpoint=False)+np.pi/2/XF/2; c,s_=np.cos(th),np.sin(th)
    ro=float(np.dot(seg_out,seg_in)/np.sqrt(np.dot(seg_out,seg_out)*np.dot(seg_in,seg_in)+1e-20))
    comp=1/np.sqrt(c**2+s_**2+2*ro*c*s_) if ro>0 else 1.0
    # target power = interpolated powers of the two partners' own levels
    mix=(seg_out*c+seg_in*s_)*comp
    end=le+int(TAIL*SR); end=min(end,n)
    y2=x[:end].copy(); y2[le-XF:le]=mix
    # fades: 2ms in, tail fade out
    fi=int(0.002*SR); y2[:fi]*=np.linspace(0,1,fi)
    fo=int(FADE*SR); y2[-fo:]*=np.cos(np.linspace(0,np.pi/2,fo))
    # measurements on the final loop
    loop=y2[ls:le]
    tr2=f0_track(y2,SR,fmin,fmax,t0=ls/SR,t1=le/SR)
    fm=float(np.median(tr2[:,1])); mid=69+12*np.log2(fm/440)
    root=int(round(mid)); cents=float((mid-root)*100); lab_cents=float((mid-lm)*100)
    vib=float(np.std(1200*np.log2(tr2[:,1]/fm))) if len(tr2)>2 else float('nan')
    # seam metrics from the wrapped playback
    w=int(0.02*SR); wrap=np.r_[y2[le-w:le],y2[ls:ls+w]]
    lvl=abs(db(rms(y2[le-w:le]))-db(rms(y2[ls:ls+w])))
    sd2=spec_diff(y2[le-4096:le],y2[ls:ls+4096])
    step=abs(y2[ls]-y2[le-1]); d_typ=np.mean(np.abs(np.diff(loop)))
    q=len(loop)//5; drift=db(rms(loop[-q:]))-db(rms(loop[:q]))
    # envelope bump through crossfade zone vs both neighbours
    bump=db(rms(y2[le-XF:le]))-0.5*(db(rms(y2[le-2*XF:le-XF]))+db(rms(y2[ls:ls+XF])))
    peak=float(np.abs(y2).max())
    res.append(dict(v=v,label=nm,labelMidi=lm,f=f,ls=ls,le=le,len=len(y2),y=y2,rms_loop=float(rms(loop)),
        measuredMidi=float(mid),rootNote=root,cents=cents,label_dev_cents=lab_cents,loop_s=(le-ls)/SR,periods=(le-ls)/(SR/fm),
        seam_level_db=float(lvl),seam_spec_db=sd2,seam_step_ratio=float(step/d_typ),drift_db=float(drift),rho=rho0,rho_xf=ro,xf_bump_db=float(bump),
        vib_cents_std=vib,lr_corr=corr,onset_s=on/SR,peak=peak,cost=float(cost)))
    print(inst,v,nm,'root',root,'cents %.1f'%cents,'loop %.2fs'%res[-1]['loop_s'],'seam dB %.2f spec %.2f drift %.2f vib %.1f'%(lvl,sd2,drift,vib),flush=True)
# normalisation per layer
lay={}
for r in res: lay.setdefault(r['v'],[]).append(r)
nat={v:np.median([r['rms_loop'] for r in rs]) for v,rs in lay.items()}
# global scale so loudest peak after per-layer levelling is -1 dBFS
gains={}
def peak_after(scale):
    return max(r['peak']*scale*nat[r['v']]/r['rms_loop'] for r in res)
loud=max(lay,key=lambda k:nat[k])
if inst in FLUID: scale=min(1.0,0.891/peak_after(1.0))  # keep the level FluidR3 gave the instrument, unless a peak would exceed -1 dBFS
else: scale=min(10**(-18/20)/nat[loud],0.891/peak_after(1.0))  # loud layer median loop RMS -> -18 dBFS unless a peak would exceed -1 dBFS
for r in res:
    g=scale*nat[r['v']]/r['rms_loop']; r['gain_db']=float(db(g)); r['y']=r['y']*g
os.makedirs(out,exist_ok=True)
meta={'layers':{LAYERS[v][0]:dict(lowVelocity=LAYERS[v][1],highVelocity=LAYERS[v][2],natural_loop_rms_dbfs_before_scale=float(db(nat[v])),loop_rms_dbfs_after=float(db(nat[v]*scale))) for v in lay},'files':[]}
for v,rs in lay.items():
    name=LAYERS[v][0]; os.makedirs(f'{out}/{inst}/{name}',exist_ok=True)
    rs.sort(key=lambda r:r['rootNote'])
    for r in rs:
        fn=f"{inst}/{name}/{r['rootNote']}.flac"
        sf.write(f"{out}/{fn}",np.clip(r['y'],-1,1),SR,format='FLAC',subtype='PCM_16')
        r.pop('y'); r['file']=fn; r['layer']=name; meta['files'].append(r)
json.dump(meta,open(f'{out}/{inst}_meta.json','w'),indent=1)
