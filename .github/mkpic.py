import base64,io,json,sys
from PIL import Image,ImageDraw
W,H=3840,2160; im=Image.new('RGB',(W,H)); d=ImageDraw.Draw(im)
for x in range(0,W,240):
    for y in range(0,H,240): d.rectangle([x,y,x+239,y+239],fill=((x*255//W),(y*255//H),120 if (x//240+y//240)%2 else 200))
d.ellipse([W//2-400,H//2-400,W//2+400,H//2+400],fill='white'); d.rectangle([0,0,W-1,H-1],outline='yellow',width=30)
def u(i,q=80): b=io.BytesIO(); i.save(b,'JPEG',quality=q); return 'data:image/jpeg;base64,'+base64.b64encode(b.getvalue()).decode()
t=u(im.resize((300,169))); w={"id":"aaaaaa","path":u(im),"thumbs":{"large":t,"original":t,"small":t},"dimension_x":W,"dimension_y":H,"resolution":"3840x2160","favorites":1,"category":"anime","colors":[],"url":"https://wallhaven.cc/w/aaaaaa","views":1,"file_size":1,"file_type":"image/jpeg","created_at":"","purity":"sfw","ratio":"1.78","source":""}
json.dump({"settings":{"interests":["nature"],"tabs":None},"marks":{"aaaaaa":{"s":"f","at":1,"w":w}}},open(sys.argv[1],'w'))
