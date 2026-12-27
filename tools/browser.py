"""Encode actual GPU surfaces and split irradiance for Three.js. No photo plates/portals."""
import numpy as np, os,sys,cv2,json,gzip,time,hashlib,math
from pathlib import Path
cv2.setNumThreads(2)
R=Path(__file__).resolve().parents[1];H=R/os.getenv("NEROLI_BUILD",".")/'assets';P=H/'chunks';P.mkdir(exist_ok=True);start=time.time()
def dump(name,blocks,compress=True):
    fn=P/(name+'.z' if compress else name+'.bin')
    with (gzip.open(fn,'wb',compresslevel=1) if compress else open(fn,'wb')) as out:
        for a in blocks:out.write(memoryview(np.ascontiguousarray(a)))
surfaces=json.loads((H/'surfaces.json').read_text('utf8'))
groups=json.loads((H/'groups.json').read_text('utf8'))
V=np.memmap(H/'verts.bin','f',mode='r').reshape(-1,9)
F=np.memmap(H/'tris.bin','u4',mode='r').reshape(-1,3)
Q=np.memmap(H/'illumination.bin','f',mode='r').reshape(-1,8)
T=np.memmap(H/'textures.bin','u1',mode='r').reshape(-1,4)
M=surfaces['materials']
def tiles():
  n=0
  with open(P/'base.bin','wb') as base,open(P/'detail.bin','wb') as details:
    for i,r in enumerate(M):
        sx=r[14];j=r[13]
        if not sx:r[15]=-1;continue
        r[15]=n;n+=1
        t=T[j:j+2*sx*sx].reshape(2,sx,sx,4)
        a=cv2.resize(t[0],(512,512),interpolation=cv2.INTER_AREA)
        b=cv2.resize(t[1],(256,256),interpolation=cv2.INTER_AREA)
        a.tofile(base);b.tofile(details)
  sky=np.memmap(H/'sky.bin','f',mode='r').reshape(512,1024,4)
  sky.astype('<f2').tofile(P/'env.bin')
  return n
layers=tiles()
np.asarray(M,'<f4').tofile(P/'mat.bin')
def pack(v,f,light):
    c=(v[:,:3].min(0)+v[:,:3].max(0))*.5
    sc=max(1.0,float(np.abs(v[:,:3]-c).max()))/32762.
    count=len(v)
    pos=np.zeros((count,4),'<i2');pos[:,:3]=np.rint((v[:,:3]-c)/sc).astype('i2')
    pos[:,3]=v[:,8].astype('i2')
    normal=np.zeros((count,4),'u1');normal[:,:3]=np.rint((.5+v[:,3:6]*.5).clip(0,1)*255)
    uv=v[:,6:8].astype('<f2')
    lum=np.empty((count,8),'u1')
    lum[:,:4]=np.rint(np.clip(light[:,:4]*[.415,.415,.415,1],0,1)**.45*255)
    lum[:,4:]=np.rint(np.clip(light[:,4:]*[.55,.55,.55,1],0,1)**.45*255)
    return [pos,normal,uv,lum,f.astype('<u4')],c.tolist(),sc
def browser(g,v,tri):
    tag=g.startswith
    cell=0 if tag(('10-E','20-E','20-I','lamps','10-F')) else .0085 if tag(('10-','20-')) else .004 if tag(('shell10','shell20','shell15')) else .006 if tag('street-town') else .018 if tag(('out-43','out-45','out-47')) else 0
    if cell:
      p=V[v:v+tri[0],:];f=tri[1]
      x,y,z=np.rint((p[:,:3]-p[:,:3].min(0))/cell).astype('i8').T
      code=x+(y<<15)+(z<<30)+(p[:,8].astype('i8')<<46)
      if not tag('out'):
        # Preserve hard normals across the room shell.
        for i in range(3):code=code*5+np.rint(p[:,3+i]*1.5).astype('i8')
      # Preserve thin single and double layers, offset sidewalk tiles, flower heads, UV breaks.
      mt=p[:,8].astype('i4')
      exact=((flags[mt]&32)!=0)|(mt==53)|(mt==54)|((mt>=209)&(mt<=212))|(mt==262)|(mt==263)
      if g=='out-43-0' or g.startswith('out-46'):
          exact|=(mt>=221)&(mt<=229)
          exact|=(p[:,0]<-1.92)&(p[:,0]>-7.2)&(p[:,1]>-3.9)&(p[:,1]<0)
      code[exact]=np.arange(exact.sum(),dtype='i8')-2**62
      _,ix,inv=np.unique(code,return_index=True,return_inverse=True)
      f=inv.ravel()[f].astype('i4')
      a,b,c=f.T
      f=f[(a!=b)&(a!=c)&(b!=c)]
      return ix+v,f
    return np.arange(v,v+tri[0]),tri[1]
manifest=[];nv=nf=0;flags=np.array([int(r[12]) for r in M])
for g,vs,fs,n,t,low,high in groups:
    src=F[fs:fs+t]-vs
    keep,tri=browser(g,vs,(n,src))
    xyz=V[keep];li=Q[keep]
    trans=(flags[xyz[tri[:,0],8].astype('i')]&3)!=0
    for clear in [False,True]:
        draw=tri[trans==clear]
        if not len(draw):continue
        # Sector each floor spatially. Cull whole groups in the Three camera frustum.
        centres=(xyz[draw[:,0],:3]+xyz[draw[:,1],:3]+xyz[draw[:,2],:3])/3
        grid=4 if len(draw)>250000 else 9
        if g.startswith('street'):grid=12 if g in ('street-canopy','street-ground','street-furniture') else 18
        key=np.zeros(len(centres),dtype='i') if len(draw)<80000 else (np.floor(centres[:,0]/grid)+np.floor(centres[:,1]/grid)*128).astype('i')
        idx=np.argsort(key,kind='stable'); runs=np.split(idx,np.flatnonzero(np.diff(key[idx]))+1)
        small=np.concatenate([a for a in runs if len(a)<15000]+[np.zeros(0,'i')])
        runs=[a for a in runs if len(a)>=15000]
        if len(small):runs.append(small)
        for run in runs:
            pick,idx=np.unique(draw[run].ravel(),return_inverse=True)
            data,center,scale=pack(xyz[pick],idx.ravel(),li[pick])
            file='m'+str(len(manifest));dump(file,data)
            lo=xyz[pick,:3].min(0);hi=xyz[pick,:3].max(0)
            manifest.append(dict(g=g,file=file,n=len(pick),i=int(idx.size),clear=bool(clear),center=center,scale=scale,min=lo.tolist(),max=hi.tolist()))
            nv+=len(pick);nf+=int(idx.size//3)
    print(g,len(manifest),nv,nf,'%.1fs'%(time.time()-start),flush=True)
with (P/'index.json').open('w',encoding='utf8') as f:json.dump(dict(layers=layers,materials=len(M),mesh=manifest,sun=surfaces['sun']),f,separators=(',',':'))
print('BROWSER',len(manifest),nv,nf,layers)