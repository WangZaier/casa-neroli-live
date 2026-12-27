"""Pack source material images as sRGB+coverage and linear normal/roughness/metal planes."""
from pathlib import Path
import numpy as np,os,cv2,json,math,struct
cv2.setNumThreads(3)
R=Path(__file__).resolve().parents[1]; A=R/os.getenv('NEROLI_BUILD','.')/'assets'; W=R/'out'; I=W/'packed'
pal=json.loads((W/'palette.json').read_text('utf8'))
sc=json.loads((W/'scene.json').read_text('utf8'))
mm=pal['materials'];li=sc['lights']
# Late spring at solar noon. Store both the direction and irradiance in
# the scene manifest so native, browser shadows, and reflections agree.
sun=li[0].copy()
sun_axis=np.array([.285,-.378,.882],dtype='f')
sun_axis/=np.linalg.norm(sun_axis)
sun[3]=(-sun_axis).tolist()
sun[4]=7.85
sun[5]=[1.,.951,.872]
def srgb(x):
    y=np.clip(x,0,1)
    return np.where(y<=.0031308,12.92*y,1.055*y**(1/2.4)-.055)
def lin(y):
    return np.where(y<=.04045,y/12.92,((y+.055)/1.055)**2.4)
def im(name,n):
    picture=cv2.imread(str(I/name),-1)
    if picture is None:raise ValueError(name)
    if picture.dtype==np.uint16:picture=(picture//257).astype('u1')
    pic=cv2.resize(picture,(n,n),interpolation=cv2.INTER_AREA).astype('f')/255
    if pic.ndim==2:pic=np.repeat(pic[:,:,None],3,axis=2)
    if pic.shape[2]==4:pic=pic[:,:,[2,1,0,3]]
    else:pic=pic[:,:,::-1]
    return np.ascontiguousarray(pic[::-1])
def mask(name,n):
    tex=im(name,n)
    return tex[:,:,3] if tex.shape[-1]>3 and np.std(tex[:,:,3])>.03 else tex[:,:,0]
def to8(a):return np.rint(np.clip(a,0,1)*255.).astype('u1')
def opt(x):return np.array(x,dtype='f')
def texture(m,n,flags):
    c=opt(m['rgb'])
    r=m['r']; metal=m['m'];amt=m['amt']
    rgba=np.ones((n,n,4),'u1')*255; extra=np.zeros_like(rgba);extra[:,:,:2]=128
    name=m['name'];oc='tree_' in name and 'leaves' in name
    if 'base' in m:
        tex=im(m['base'],n)
        al=lin(tex[:,:,:3])
        if m['mono']:al=(al@opt([.2126,.7152,.0722]))[:,:,None]
        tint=opt(m['tint'])
        col=c*(1-amt)+tint*al*amt
        if m['gl']:col=al*opt(m['rgb'])
        if 'Archive •' in name:col=al*.92
        if (m['sheen']>.01 and name.startswith('N /') and 'Archive' not in name) or 'Antique tile' in name:
            mono=(lin(tex[:,:,:3])@opt([.3,.57,.13]))
            base=c
            if 'Old rose' in name:base=opt([.435,.185,.10])
            if 'Bouclé' in name:base=opt([.715,.63,.492])
            ratio=(mono+.005)/np.maximum(.006,mono.mean()+.005)
            grain=.32 if ('Pearl' in name or 'Washed' in name or 'Linen' in name) else .56
            if 'damask' in name:
                grain=1.45
                tw=32*np.arange(n,dtype='f')/n
                xx,yy=np.meshgrid(tw*3.14159,tw*3.14159)
                silk=np.cos(xx+np.sin(yy*2)*.3)*np.cos(yy)
                ratio=.7*ratio+.3+.38*np.exp(-np.square((silk-.27)*9.))
            if 'Voile' in name:grain=.28
            col=base*np.clip((ratio[:,:,None]-1)*grain+1,.42,1.85)
        if 'Botanical •' in name:
            col=lin(tex[:,:,:3])*.83+opt([.012,.021,.005])
        if 'mask' in m:
            alpha=mask(m['mask'],n)
            rgba[:,:,3]=to8(alpha)
        elif tex.shape[-1]>3:rgba[:,:,3]=to8(tex[:,:,3])
        if name=='jacaranda_tree_leaves':
            # Pad covered colour through the transparent area of this cutout
            # atlas so bilinear filtering and the distant mips never bleed black.
            a=rgba[:,:,3:4].astype('f')/255.
            ref=col[a[:,:,0]>.88].mean(0)
            col=np.clip((col*a+ref*(1.-a))*opt([.77,.95,1.10]),0,.55)
        elif oc:
            col=np.clip(.92*col+opt([.012,.022,.003]),0,.43)
            repeats=2 if 'small' in name else 3
            small=n//repeats
            pick=((np.arange(n)*repeats)%n).astype(int)
            col=col[pick][:,pick]
            rgba=rgba[pick][:,pick]
            gy,gx=np.mgrid[-1:1:complex(n),-1:1:complex(n)]
            edge=np.clip(1.06-np.sqrt(gx*gx+gy*gy),0,1)
            rgba[:,:,3]=to8(rgba[:,:,3]*(np.clip(edge*3.95,0.,1.))/255.)
        if name.endswith('Voile • flax'):col=c*.68+.32*col
        if name.endswith('Sage-grey • painted wood'):col=col*.95
    else:
        col=c
    if 'Calacatta' in name or 'Emperador' in name:
        # Veins in the tabletop shaders, not a photo projected onto the furniture.
        a=next(m for m in mm if 'Gris marble' in m['name'])
        uv=im(a['base'],n)[:,:,:3]
        col=c*(.8+.3*uv)
        x,y=np.meshgrid(np.arange(n,dtype='f')/n,np.arange(n,dtype='f')/n)
        rgen=np.random.default_rng(51); noise=0
        for k in range(2,9):
            z=rgen.normal(0,1,(2**k,2**k)).astype('f')
            noise+=cv2.resize(z,(n,n),interpolation=cv2.INTER_CUBIC)/(1.98**k)
        vein=np.abs(np.sin(11*x+7*y+3.8*noise))
        col*=1.-(.48*np.exp(-vein*9)+.22*np.exp(-vein*2.8))[:,:,None]
    rgba[:,:,:3]=to8(srgb(col))
    if 'nor' in m:
        nm=im(m['nor'],n)[:,:,:2]
        extra[:,:,:2]=to8(.5+(nm-.5)*min(m['normal'],1.5))
    if 'rough' in m:
        pack=im(m['rough'],n)
        if m['gl']:
            r=pack[:,:,1]*max(.18,m['r'])
            metal=pack[:,:,2]*m['m']
        else:r=pack[:,:,1]*m['ratio'][0]+m['ratio'][1]
    extra[:,:,2]=to8(r);extra[:,:,3]=to8(metal)
    return rgba,extra
def getN(m):
    k=m['name']
    if not m.get('base') and not ('Calacatta' in k or 'Emperador' in k):return 0
    if k in ['jacaranda_tree_trunk','jacaranda_tree_leaves','jacaranda_tree_branches','tree_small_02_trunk','street_lamp_01']:return 1024
    if any(s in k for s in ['Waxed floor','Oiled walnut','French oak','Archive • 445311','Archive • 453237','Bouclé','Calacatta','Honeycomb','Pearl linen','Washed cotton','Cotton • windowpane','Chenille','Cotton • cherries','Rinsed linen','Drapery','Woven jute','Cotton • bath terry','Olive weave','Chalk • interior','Understory','Tumbled travertine','Chip seal','Chaux •','Wool • loom','Pavé de rue','Champagne pea']):return 1024
    if any(s in k for s in ['Bibliothèque','Wool • tied','lamp','Metal','weed_','gloves','Chiselled','Antique tile','Kettle','Satin ','pot_clay','crystalline','flower','shrub','grass_','twig','Pale calcaire','Camera_01','Bark','bark','Book','wine_bottles','alarm_clock','potted','spoon']):return 256
    return 512
def flags(m):
    k=m['name'];f=0
    if m['trans']>.5 or ('glass' in k.lower() and 'bot' not in k.lower()):f|=1
    if 'Voile' in k:f|=2
    if 'mask' in m:f|=4
    if any(s in k for s in ['Botanic','grass_','flower_','leaves','fern','ivy','weed','shrub','bush','sorrel','iceplant','leaf','Understory','ridge','Stone pine hills']):f|=8
    if 'Linen • translucent' in k or 'Raffia' in k or 'raffia' in k:f|=16
    if m['sheen']>.09:f|=32
    if 'Low iron' in k or 'borosilicate' in k:f|=64
    if 'mirror' in k:f|=128
    if 'Waxed' in k:f|=256
    if 'tree_' in k and 'leaves' in k:f|=512
    if 'Dining •' in k:f &= ~8
    return f
records=[];counts={1024:0,512:0,256:0}
texoff=0
with (A/'textures.bin').open('wb') as out:
 for i,m in enumerate(mm):
    n=getN(m);f=flags(m);layer=-1
    addr=texoff
    mean=opt(m['rgb'])
    if 'petal / ' in m['name']:
        # The authoring graph tints these flowers using object colors rather than a flat socket.
        petals={'oldRose':[.60,.159,.121],'teaRose':[.958,.525,.351],
          'eggshell':[.941,.858,.757],'peach':[.905,.425,.283],'blush':[.864,.518,.462],
          'heart':[.625,.277,.074],'shellrose':[.916,.708,.651],'cerise':[.587,.105,.147],'sherbet':[.946,.534,.355]}
        mean=opt(petals[m['name'].split(' / ')[-1]])
    if n:
        a,b=texture(m,n,f)
        if a[:,:,3].min()<100:f|=4
        mean=lin(a[::8,::8,:3].astype('f')/255.).mean((0,1))
        layer=counts[n];counts[n]+=1
        a.tofile(out); b.tofile(out);texoff+=n*n*2
    e=opt(m['emit'])*m['strength']
    if 'street_lamp' in m['name']:e=e*0
    rec=[*mean,float(m['r']),*e,float(m['m']),float(m['alpha']),float(m['trans']),float(m['sheen']),float(m['coat']),int(f),int(addr),int(n),int(layer)]
    records.append(rec)
lights=[]
for name,k,p,axis,energy,col,sz in li:
    if energy<.001 or k=='SUN':continue
    practical=int(name.startswith('05'))
    radius=sz*.5 if k=='AREA' else sz
    if k!='AREA':axis=[0.,0.,0.]
    lights.append([*p,max(.022,radius),*axis,practical,*col,energy])
sky=pal['sky']
s=cv2.imread(str(I/sky['im']),-1)[:,:,::-1]
s=cv2.resize(s,(1024,512),interpolation=cv2.INTER_AREA)
s=np.minimum(s,3.6)*opt(sky['tint'])*sky['strength']
np.concatenate((s,np.ones_like(s[:,:,:1])),2).astype('<f').tofile(A/'sky.bin')
with (A/'materials.bin').open('wb') as f:
    f.write(struct.pack('<4I',len(records),len(lights),texoff,0))
    f.write(struct.pack('<8f',*(-opt(sun[3])),sky['angle'],*sun[5],sun[4]))
    for v in records:f.write(struct.pack('<12f3Ii',*v))
    for l in lights:f.write(struct.pack('<12f',*l))
(A/'surfaces.json').write_text(json.dumps({'materials':records,'names':[m['name'] for m in mm],'layers':counts,'sun':dict(axis=sun_axis.tolist(),radiance=(opt(sun[5])*sun[4]/math.pi).tolist())},ensure_ascii=False,default=float),encoding='utf8')
print('SURFACES',len(records),counts,texoff*4//1048576,'MiB','lamps',len(lights))