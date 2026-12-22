import re,sys,json,base64,numpy as np
src=open('/dev/stdin').read() if False else None
import concurrent.futures as cf, io, time, urllib.parse, urllib.request, onnxruntime as ort
from PIL import Image
S={"anime":("","010"),"cars":("car","100"),"nature":("nature","100"),"space":("space","100"),"cats":("cats","100"),"food":("food","100"),"architecture":("architecture","100"),"minimal":("minimalism","111"),"mountains":("mountains","100"),"ocean":("sea","100"),"flowers":("flowers","100"),"aircraft":("aircraft","100"),"cyberpunk":("cyberpunk","111"),"forest":("forest","100"),"people":("","001"),"city":("cityscape","100"),"motorcycles":("motorcycle","100"),"pixel":("pixel art","111"),"fantasy":("fantasy art","111"),"abstract":("abstract","111"),"any":("","111")}
M,D=np.array([.48145466,.4578275,.40821073],np.float32),np.array([.26862954,.26130258,.27577711],np.float32)
s=ort.InferenceSession("src-tauri/resources/ai/model.onnx")
g=lambda u: urllib.request.urlopen(urllib.request.Request(u,headers={"User-Agent":"WallReco/ci"}),timeout=60).read()
def look(w):
    im=Image.open(io.BytesIO(g(w["thumbs"]["large"]))).convert("RGB"); x=((np.asarray(im.resize((224,224),Image.BICUBIC),np.float32)/255-M)/D).transpose(2,0,1)[None]; v=s.run(None,{"pixel_values":x})[0][0]; v/=np.linalg.norm(v)
    return w["id"],w["category"],base64.b64encode(np.round(v/np.abs(v).max()*127).astype(np.int8).tobytes()).decode()
for n,(q,k) in S.items():
    for pg in ((1,2) if n!="any" else (1,3,5,7,9,11)):
        time.sleep(1.5); p={"categories":k,"purity":"100","atleast":"3840x2160","ratios":"16x9","sorting":"favorites","page":pg}
        if q: p["q"]=q
        with cf.ThreadPoolExecutor(8) as ex:
            for r in ex.map(look,json.loads(g("https://wallhaven.cc/api/v1/search?"+urllib.parse.urlencode(p)))["data"]): print("ROW",n,*r,flush=True)
