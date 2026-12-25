import time,math
from Xlib import X,XK,display
from Xlib.ext import xtest
d=display.Display(":78"); root=d.screen().root; pos=[560,470]; t0=time.time()
def mv(x,y): xtest.fake_input(d,X.MotionNotify,x=int(x+210),y=int(y+58)); d.sync(); pos[:]=[x,y]
def glide(x,y,s,f=None):
    a=list(pos); n=max(2,int(s*60)); t=time.time()
    for i in range(1,n+1):
        u=i/n; e=u*u*(3-2*u); mv(*(f(u) if f else (a[0]+(x-a[0])*e,a[1]+(y-a[1])*e))); time.sleep(max(0,t+i*s/n-time.time()))
def b(k): xtest.fake_input(d,X.ButtonPress if k else X.ButtonRelease,1); d.sync()
def until(t): time.sleep(max(0,t0+t-time.time()))
def click(x,y): glide(x,y,.5); time.sleep(.1); b(1); time.sleep(.08); b(0)
def wins(): return [w for w in root.query_tree().children if w.get_attributes().map_state==2 and w.get_geometry().width>50]
mv(560,470)
for t,x,y in [(1.2,822,43),(2.6,716,368),(4,716,368),(5.4,816,368),(6.6,63,310),(7.6,822,43)]: until(t); click(x,y)
for i in range(5): time.sleep(.12); b(1); time.sleep(.03); b(0)
until(10); glide(333,110,.4); b(1); glide(333,60,.5); b(0)
