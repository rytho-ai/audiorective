import sys,glob,numpy as np,pedalboard
p=pedalboard.load_plugin(glob.glob(sys.argv[1]+"/built/*.vst3")[0]); ON=lambda n,v,t:(bytes([0x90,n,v]),t); OFF=lambda n,t:(bytes([0x80,n,0]),t)
r=lambda m,d=2.0:p(m,duration=d,sample_rate=48000,num_channels=2,reset=True)
pk=lambda x:float(np.abs(x).max())
def pitch(x):
    x=x[0][24000:24000+32768]; s=np.abs(np.fft.rfft(x*np.hanning(len(x)),1<<18)); f=np.fft.rfftfreq(1<<18,1/48000); m=(f>80)&(f<1000); i=np.argmax(s*m); return f[i]
loud=r([ON(57,127,.05),OFF(57,1.5)]); soft=r([ON(57,30,.05),OFF(57,1.5)]); chord=r([ON(n,100,.05) for n in(48,52,55,60)]); bent=r([(bytes([0xe0,127,127]),.01),ON(57,127,.05),OFF(57,1.5)]); tail=r([ON(57,127,.05),OFF(57,.3)],6)
print(sys.argv[1],"| knobs:",", ".join(k for k in p.parameters if 'midi' not in k)); print("   peak %.2f soft %.2f chord %.2f | pitch %.1f Hz, wheel up %.1f Hz | after 5 s %.4f"%(pk(loud),pk(soft),pk(chord),pitch(loud),pitch(bent),pk(tail[:,240000:])))
