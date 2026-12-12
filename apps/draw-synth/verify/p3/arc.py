import json,math,sys
a0,a1,r=float(sys.argv[1]),float(sys.argv[2]),float(sys.argv[3]); n=int(sys.argv[4]) if len(sys.argv)>4 else 30
c=[]
pts=[(720+r*math.sin(math.radians(a0+(a1-a0)*i/n)),425-r*math.cos(math.radians(a0+(a1-a0)*i/n))) for i in range(n+1)]
c.append(["mouse","move",str(int(pts[0][0])),str(int(pts[0][1]))]);c.append(["mouse","down"])
for x,y in pts[1:]: c.append(["mouse","move",str(int(x)),str(int(y))])
c.append(["mouse","up"]); print(json.dumps(c))
