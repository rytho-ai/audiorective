import os,sys,time
pid=sys.argv[1]; dur=float(sys.argv[2]); tck=os.sysconf('SC_CLK_TCK')
def snap():
    r={}
    for t in os.listdir(f'/proc/{pid}/task'):
        try:
            name=open(f'/proc/{pid}/task/{t}/comm').read().strip(); s=open(f'/proc/{pid}/task/{t}/stat').read().rsplit(')',1)[1].split(); r[t]=(name,int(s[11])+int(s[12]))
        except Exception: pass
    return r
a=snap(); t0=time.time(); time.sleep(dur); b=snap(); el=time.time()-t0
rows=sorted(((b[k][1]-a[k][1])/tck/el*100,b[k][0],k) for k in b if k in a)[::-1]
for c,n,k in rows[:8]: print('%6.1f%%  %s (tid %s)'%(c,n,k))
