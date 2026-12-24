import sys, numpy as np, struct
def rd(p):
    b=open(p,'rb').read(); i=12; 
    while i<len(b):
        k,n=b[i:i+4],struct.unpack('<I',b[i+4:i+8])[0]
        if k==b'fmt ': f=struct.unpack('<HHIIHH',b[i+8:i+24])
        if k==b'data': d=b[i+8:i+8+n]
        i+=8+n+(n&1)
    ch,bits=f[1],f[5]
    if bits==32: x=np.frombuffer(d,'<f4').astype(float)
    elif bits==24: a=np.frombuffer(d[:len(d)//3*3],'u1').reshape(-1,3).astype(np.int32); x=((a[:,0]|a[:,1]<<8|a[:,2]<<16)<<8>>8)/2**23
    else: x=np.frombuffer(d,'<i2')/2**15
    return x.reshape(-1,ch),f
a,fa=rd(sys.argv[1]); b,fb=rd(sys.argv[2]); print(fa,fb,a.shape,b.shape,'peaks',abs(a).max(),abs(b).max())
n=min(len(a),len(b)); e=abs(a[:n]-b[:n]); print('largest difference',e.max(),'dB',20*np.log10(e.max()+1e-30),'first at',int(np.argmax(e.max(1)>1e-6)))
