import io,json,time,urllib.parse,urllib.request,concurrent.futures as cf,numpy as np
from PIL import Image
g=lambda u: urllib.request.urlopen(urllib.request.Request(u,headers={"User-Agent":"WallReco/ci"}),timeout=60).read()
def st(w):
    a=np.asarray(Image.open(io.BytesIO(g(w["thumbs"]["large"]))).convert("RGB"),np.float32)@np.array([.2126,.7152,.0722],np.float32); return (a<20).mean(),(a<40).mean(),a.mean(),(a>150).mean()
for n,q,k,c in [("any","","111",""),("anime","","010",""),("cars","car","100",""),("nature","nature","100",""),("oled","black background","111","000000"),("anime oled","black background","010","000000"),("cars oled","car black background","111","000000"),("dark tag","dark","111","")]:
    s=[]
    for pg in range(1,4):
        time.sleep(1.5); p={"categories":k,"purity":"100","atleast":"3840x2160","ratios":"16x9","sorting":"favorites","page":pg,**({"q":q} if q else {}),**({"colors":c} if c else {})}
        with cf.ThreadPoolExecutor(8) as ex: s+=list(ex.map(st,json.loads(g("https://wallhaven.cc/api/v1/search?"+urllib.parse.urlencode(p)))["data"]))
    s=np.array(s); f=lambda m: f"{100*m.mean():.0f}%"
    b,u,l,o=s.T
    print("ROW",n,len(s),"oled now",f((b>=.4)&(l<=60)),"| b.3 l65",f((b>=.3)&(l<=65)),"| b.25 l70",f((b>=.25)&(l<=70)),"| u.45 l65 o<.12",f((u>=.45)&(l<=65)&(o<.12)),"| u.5 l60",f((u>=.5)&(l<=60)),"|| dark l<=70",f(l<=70),"l<=80",f(l<=80),"l<=80&o<.15",f((l<=80)&(o<.15)),"l<=90&o<.15",f((l<=90)&(o<.15)),"| mean pct",np.percentile(l,[10,25,50,75]).round(),flush=True)
