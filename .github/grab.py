# KDE's own screenshots. grab.py out.png | grab.py out-dir seconds
import sys,os,time,threading
import gi; from gi.repository import Gio,GLib
import numpy as np; from PIL import Image
bus=Gio.bus_get_sync(Gio.BusType.SESSION)
def one():
    r,w=os.pipe(); buf=[]
    t=threading.Thread(target=lambda:[buf.append(x) for x in iter(lambda:os.read(r,1<<20),b'')]); t.start()
    fds=Gio.UnixFDList.new_from_array([w])
    v,_=bus.call_with_unix_fd_list_sync('org.kde.KWin','/org/kde/KWin/ScreenShot2','org.kde.KWin.ScreenShot2','CaptureActiveScreen',GLib.Variant('(a{sv}h)',({'native-resolution':GLib.Variant('b',True)},0)),None,0,8000,fds,None)
    del fds; t.join(8); os.close(r); m=v.unpack()[0]; a=np.frombuffer(b''.join(buf),np.uint8).reshape(m['height'],m['stride'])[:,:m['width']*4].reshape(m['height'],m['width'],4)
    a=a[:,:,2::-1].copy()
    return a if a.shape[1]==1920 else np.asarray(Image.fromarray(a).resize((1920,1080)))
if len(sys.argv)==2: Image.fromarray(one()).save(sys.argv[1])
else:
    out,secs=sys.argv[1],float(sys.argv[2]); os.makedirs(out,exist_ok=True); t0=time.time(); F=[]
    print('go',flush=True)
    while time.time()-t0<secs: t=time.time()-t0; F.append((t,one()))
    k=[]; last=None
    for t,a in F:
        if last is None or np.abs(a.astype(np.int16)-last).mean()>0.02: k.append((t,a)); last=a.astype(np.int16)
    b=F[0][1].astype(np.int16); print(len(F),'shots,',len(k),'different')
    for t,a in k: d=np.abs(a.astype(np.int16)-b).max(2)>24; print(f'{t:.2f}s changed {d.mean()*100:.2f}%  titlebar {d[84:114,300:1500].mean()*100:.1f}%  sidebar {d[210:900,300:500].mean()*100:.1f}%')
    k=k[:32]; s=Image.new('RGB',(4*404,((len(k)+3)//4)*231),'red')
    from PIL import ImageDraw
    for i,(t,a) in enumerate(k):
        im=Image.fromarray(a).resize((400,225)); ImageDraw.Draw(im).text((5,5),f'{t:.2f}',fill='white'); s.paste(im,((i%4)*404,(i//4)*231))
    s.save(out+'.png')
