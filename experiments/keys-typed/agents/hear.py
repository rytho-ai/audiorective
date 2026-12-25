import sys,glob,numpy as np,pedalboard
p=pedalboard.load_plugin(glob.glob(sys.argv[1]+"/built/*.vst3")[0]); W=lambda v,t:(bytes([0xe0,v&127,v>>7]),t); N=lambda n,t,v=110:(bytes([0x90 if v else 0x80,n,v]),t)
r=lambda m,d=2.0:p(m,duration=d,sample_rate=48000,num_channels=2,reset=True); pk=lambda x:float(np.abs(x).max())
def shape(x,a,n=30000):
    x=x.mean(0)[a:a+n]; s=np.abs(np.fft.rfft(x*np.hanning(n),1<<19)); f=np.fft.rfftfreq(1<<19,1/48000); c=1200*np.log2(np.maximum(f,1)/55); g=np.arange(0,7000,2.0); return np.interp(g,c,np.log(s+1e-6))
def shift(a,b):  # cents b lies above a: the best match of the two spectra on a log scale
    best=max(range(-200,201),key=lambda k:np.corrcoef(a[400:3000],b[400+k:3000+k])[0,1]); return best*2
base=shape(r([N(57,.01)]),20000); up=shape(r([W(16383,.005),N(57,.01)]),20000); dn=shape(r([W(0,.005),N(57,.01)]),20000)
x=r([N(57,.01),N(64,.5),N(64,.9,0)],2.0); back=shift(base,shape(x,60000)); lvl=pk(x[:,60000:])
print(sys.argv[1],"| wheel up %+d, down %+d cents | soft/loud %.2f | held key after a trill: %+d cents, level %.2f | knobs: %s"%(shift(base,up),shift(base,dn),pk(r([N(57,.01,30)]))/pk(r([N(57,.01,127)])),back,lvl,", ".join(k for k in p.parameters if "midi" not in k)))
