import json, math, sys, random
secs=float(sys.argv[1]); random.seed(5); cx,cy=720,425; c=[]
tools=["鉛筆","毛邊","抹平","橡皮（拉回正弦）"]
moves=int(secs*60); done=0; seg=0
while done<moves:
    seg+=1
    c.append(["click",'[aria-label="%s"]'%random.choice(tools[:2]+tools)])
    n=random.randint(80,160); done+=n; th=random.random()*6; pts=[]
    for i in range(n):
        th+=0.05+0.02*math.sin(i/37); rr=118+45*math.sin(i/23+seg)+25*math.sin(i/7.3)
        pts.append((cx+rr*math.sin(th),cy-rr*math.cos(th)))
    c.append(["mouse","move",str(int(pts[0][0])),str(int(pts[0][1]))]); c.append(["mouse","down"])
    for x,y in pts[1:]: c.append(["mouse","move",str(int(x)),str(int(y))])
    c.append(["mouse","up"])
print(json.dumps(c))
