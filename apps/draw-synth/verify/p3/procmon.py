import os, sys, time, json, re
udd=sys.argv[1]; out=sys.argv[2]; dur=float(sys.argv[3]); tck=os.sysconf('SC_CLK_TCK')
def pids():
    r={}
    for p in os.listdir('/proc'):
        if not p.isdigit(): continue
        try:
            cl=open(f'/proc/{p}/cmdline','rb').read().decode(errors='ignore')
        except Exception: continue
        if 'chrome' not in cl: continue
        if udd not in cl and not any(k in cl for k in ['--type=gpu-process','audio.mojom']) : continue
        m=re.search(r'--type=([a-z-]+)',cl); r[int(p)]=(m.group(1) if m else 'browser', ('audio' if 'audio.mojom' in cl else ''), udd in cl)
    return r
def stat(p):
    try:
        s=open(f'/proc/{p}/stat').read().rsplit(')',1)[1].split(); ut,st=int(s[11]),int(s[12]); rss=int(s[21])*4096/1e6
        th=int(s[17]); return ut+st, rss, th
    except Exception: return None
base=pids(); prev={p:stat(p) for p in base}; t0=time.time(); rows=[]
f=open(out,'w')
while time.time()-t0<dur:
    time.sleep(2); now=pids(); t=time.time()
    row={'t':round(t-t0,1),'procs':{}}
    for p,(typ,aud,mine) in now.items():
        s=stat(p)
        if not s: continue
        pv=prev.get(p); cpu=(s[0]-pv[0])/tck/2.0*100 if pv else 0
        prev[p]=s
        if cpu>1.0 or typ in('renderer','browser') and mine:
            row['procs'][f'{p}:{typ}{aud}{"" if mine else "*"}']=[round(cpu,1),round(s[1],1),s[2]]
    f.write(json.dumps(row)+'\n'); f.flush()
