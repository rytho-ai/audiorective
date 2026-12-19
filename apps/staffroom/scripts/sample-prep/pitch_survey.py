import sys,glob,re,numpy as np
sys.path.insert(0,'scripts'); from lib import *
d,fmin,fmax=sys.argv[1],float(sys.argv[2]),float(sys.argv[3])
for f in sorted(glob.glob(d+'/*_v2_*.wav')+glob.glob(d+'/*_v1_*.wav')):
    x,sr=load_mono(f); n=len(x)/sr
    tr=f0_track(x,sr,fmin,fmax,t0=1.0,t1=min(n-0.5,4.0))
    if len(tr)==0: print(f,'none'); continue
    m=69+12*np.log2(np.median(tr[:,1])/440)
    print(f.split('/')[-1],round(m,2),len(tr))
