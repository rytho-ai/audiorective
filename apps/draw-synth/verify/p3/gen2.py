import json, math, sys, random
secs=float(sys.argv[1]); seed=int(sys.argv[2]); full=len(sys.argv)>3 and sys.argv[3]=='full'
random.seed(seed)
cx,cy=720,425
c=[]
def move(x,y): c.append(["mouse","move",str(int(x)),str(int(y))])
def click(sel): c.append(["click",sel])
def clickxy(x,y):
    move(x,y); c.append(["mouse","down"]); c.append(["mouse","up"])
def drag(x0,y0,pts):
    move(x0,y0); c.append(["mouse","down"]);
    for (x,y) in pts: move(x,y)
    c.append(["mouse","up"])
def arc(cx,cy,r,a0,a1,n=6):
    return [(cx+r*math.sin(math.radians(a0+(a1-a0)*i/n)), cy-r*math.cos(math.radians(a0+(a1-a0)*i/n))) for i in range(n+1)]
tools=["鉛筆","毛邊","抹平","橡皮（拉回正弦）"]
knobs={"fuzz":(292,342),"smooth":(18,68),"morph":(198,248),"release":(112,162)}
th=random.random()*6
moves=int(secs*60); done=0; seg=0
mode="wave"
while done<moves:
    seg+=1
    r=random.random()
    if r<0.18: click('[aria-label="%s"]'%random.choice(tools))
    elif r<0.26: click("[aria-label=下一個音色]")
    elif r<0.33: click("[aria-label=復原]")
    elif r<0.38: click("[aria-label=重做]")
    elif r<0.50:
        k=random.choice(list(knobs)); a0,a1=knobs[k]; v0=random.random(); v1=random.random()
        pts=arc(cx,cy,278,a0+(a1-a0)*v0,a0+(a1-a0)*v1); drag(pts[0][0],pts[0][1],pts[1:])
    elif r<0.60:
        fx=random.choice([(452,600),(646,794),(840,988)]); y=757
        x0=fx[0]+17+random.random()*116; x1=fx[0]+17+random.random()*116; drag(x0,y,[(x0+(x1-x0)*i/5,y) for i in range(1,6)])
    elif r<0.68: click("[aria-label=第 %d 拍]"%random.randint(1,16))
    elif r<0.74: clickxy(895,716)
    elif r<0.80 and full and mode=="x":
        pass
    elif r<0.86:
        mode="harm" if mode=="wave" else "wave"; clickxy(527 if mode=="harm" else 476,719)
    elif r<0.92 and full:
        x0=935+random.random()*55; drag(x0,716,[(935+random.random()*55,716) for _ in range(4)])
    # then draw a stroke: 90 moves
    n=random.randint(60,140); done+=n
    th=random.random()*6
    pts=[]
    for i in range(n):
        th+=0.045+0.02*math.sin(i/37)
        rr=118+45*math.sin(i/23+seg)+25*math.sin(i/7.3)
        pts.append((cx+rr*math.sin(th),cy-rr*math.cos(th)))
    drag(pts[0][0],pts[0][1],pts[1:])
print(json.dumps([x for x in c if x]))
