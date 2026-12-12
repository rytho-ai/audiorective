import json,math,random,sys
random.seed(int(sys.argv[1])); cx,cy=720,425; k=0.983
amps=[random.choice([0.02,0.05,0.1,0.2,0.35,0.5,0.7]) if i>0 else 0.6 for i in range(32)]
c=[]
pts=[]
for i in range(32):
    for sub in (0.3,0.7):
        ang=(i+sub)*11.25; r=(64+106*math.sqrt(amps[i]))*k
        pts.append((cx+r*math.sin(math.radians(ang)),cy-r*math.cos(math.radians(ang))))
c.append(["mouse","move",str(int(pts[0][0])),str(int(pts[0][1]))]);c.append(["mouse","down"])
for x,y in pts[1:]: c.append(["mouse","move",str(int(x)),str(int(y))])
c.append(["mouse","up"]); print(json.dumps(c))
