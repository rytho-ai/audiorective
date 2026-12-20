import numpy as np, soundfile as sf, re
NOTE={'C':0,'D':2,'E':4,'F':5,'G':7,'A':9,'B':11}
def name_to_midi(n,c4=60):
    m=re.match(r'([A-G])(#?)(\d)',n); return NOTE[m[1]]+(m[2]=='#')+12*(int(m[3])+1)
def load_mono(f):
    x,sr=sf.read(f,dtype='float64'); return (x.mean(1) if x.ndim>1 else x),sr
def yin(x,sr,fmin,fmax,thr=0.15):
    n=len(x); tmax=int(sr/fmin); tmin=max(2,int(sr/fmax)); W=n-tmax
    if W<tmax: return None
    xx=x[:W]; c=np.cumsum(np.r_[0,x**2])
    # difference function via FFT
    N=1<<int(np.ceil(np.log2(n+tmax)))
    X=np.fft.rfft(x,N); Y=np.fft.rfft(xx,N)
    cc=np.fft.irfft(X*np.conj(Y),N)[:tmax+1]
    e0=c[W]-c[0]; d=np.zeros(tmax+1)
    for t in range(1,tmax+1): d[t]=e0+(c[t+W]-c[t])-2*cc[t]
    cm=np.ones_like(d); s=np.cumsum(d[1:]); cm[1:]=d[1:]*np.arange(1,tmax+1)/np.maximum(s,1e-12)
    t=tmin
    while t<tmax-1:
        if cm[t]<thr:
            while t+1<tmax and cm[t+1]<cm[t]: t+=1
            break
        t+=1
    else: t=tmin+int(np.argmin(cm[tmin:tmax]))
    a,b,c2=cm[t-1],cm[t],cm[t+1]; den=a-2*b+c2
    off=0.5*(a-c2)/den if abs(den)>1e-12 else 0
    return sr/(t+off), cm[t]
def f0_track(x,sr,fmin,fmax,win=0.12,hop=0.05,t0=0,t1=None):
    t1=t1 or len(x)/sr; out=[]
    for s in np.arange(t0,t1-win,hop):
        seg=x[int(s*sr):int((s+win)*sr)]
        r=yin(seg-seg.mean(),sr,fmin,fmax)
        if r and r[1]<0.2: out.append((s,r[0]))
    return np.array(out)
