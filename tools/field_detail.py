"""Build local instanced ground cover, branch shoots and luminaire data for WebGPU.
Use metric supports and shared lighting from the same exported house. No image assets.
Run with python tools/field_detail.py after exporting geometry and illumination.
"""
from pathlib import Path
import json, gzip, struct
import numpy as np
from scipy.spatial import cKDTree
from math import cos, sin, pi, sqrt
root = Path(__file__).resolve().parents[1]
assets = root/'assets'
out = assets/'chunks'
objects = json.loads((root/'out'/'objects.json').read_text('utf8'))
groups = json.loads((assets/'groups.json').read_text('utf8'))
V = np.memmap(assets/'verts.bin', 'f', mode='r').reshape(-1,9)
L = np.memmap(assets/'illumination.bin', 'f', mode='r').reshape(-1,8)
rng = np.random.default_rng(412301)
u = rng.uniform
# The base palette is unchanged and shared with the WebGL and OptiX versions.
start = len(json.loads((assets/'surfaces.json').read_text('utf8'))['names'])
palette = []
def paint(rgb, rough, flags):
    palette.append([*rgb,rough, 0,0,0,0, 1,0,0,0, flags,-1,0,-1])
    return len(palette)-1+start
greens = [paint(col,.46,8|1024) for col in [
    [.053,.136,.021],[.126,.232,.043],[.171,.258,.058],[.078,.151,.036],
    [.164,.212,.064],[.109,.182,.017],[.068,.113,.021],[.23,.303,.071]]]
stones = [paint(col,.81,2048) for col in [
    [.190,.132,.075],[.119,.108,.074],[.29,.265,.197],[.066,.037,.017],
    [.092,.068,.047],[.365,.271,.170],[.133,.129,.117],[.066,.054,.039]]]
ochres = [paint(col,.64,4096) for col in [
    [.311,.193,.06],[.247,.114,.037],[.157,.101,.038],[.288,.288,.057],
    [.143,.19,.037],[.32,.245,.083]]]
petal = paint([.84,.746,.555],.54,8|1024|8192)
pollen = paint([.74,.32,.044],.70,8192)
twig = paint([.095,.065,.027],.78,0)
Z = np.array([0.,0.,1.])
def unit(a):
    return a/np.maximum(1e-10,np.linalg.norm(a,axis=-1,keepdims=True))
def xy(a):
    return np.array([cos(a),sin(a),0.])
class Mesh:
    def __init__(self):
        self.verts=[]; self.idx=[]
    def point(self,p,n,c,s,t):
        self.verts.append((*p,c,*n,s,t))
    def leaf(self,base,end,side,c,bow=0.,fold=.15,detail=2,blade=False):
        # Paired blade edges share a bowed midrib. A tapered end becomes one vertex.
        delta=end-base; axis=unit(delta); tangent=unit(side)
        fwd=unit(np.cross(axis,tangent))
        offset=len(self.verts)
        for i in range(detail):
            t=i/detail
            q=base+delta*t+Z*bow*(4*t*(1-t))
            normal=unit(np.cross(delta+Z*(4*bow*(1.-2*t)),tangent))
            width=(.85-.39*t if blade else .055+.955*sin(t*pi)**.64)
            for h in [-1,1]:
                self.point(q+h*width*side,unit(normal+h*tangent*fold),c,.5+.5*h,t)
            a=offset+i*2
            if i:self.idx.extend([a-2,a-1,a,a,a-1,a+1])
        self.point(end,unit(np.cross(delta-Z*(4*bow),tangent)),c,.5,1)
        self.idx.extend([a,a+1,a+2])
    def bump(self,center,radii,c,seg=7,noise=.1):
        origin=len(self.verts)
        self.point(center+Z*radii[2],Z,c,.5,.5)
        for k in range(2):
            for i in range(seg):
                v=xy((i+.27*k)*(2*pi/seg))*[.79,1.][k]
                norm=unit(v+[1.1,.16][k]*Z)
                pt=center+(v+Z*[.72,-.32][k])*radii*(1+u(-noise,noise,3))
                self.point(pt,norm,c,v[0]*.5+.5,v[1]*.5+.5)
                a=origin+1+i;b=origin+1+(i+1)%seg
                if k==0:self.idx.extend([origin,a,b])
                else:self.idx.extend([a,a+seg,b,b,a+seg,b+seg])
def crown():
    m=Mesh()
    # Compound branch with alternating paired leaflets, in full geometry.
    bend=u(-.08,.12); rise=u(-.135,.18)
    p=lambda t:np.array([t,bend*t*t,t*rise-.16*t*t])
    m.leaf(p(0),p(1),np.array([0,.006,0]),twig,.04,.08,3,True)
    for j in range(7):
        for h in [-1,1]:
            t=.10+.135*j+u(-.025,.025)
            a=p(t)
            length=u(.16,.267)*(.6+.4*sin(t*pi))
            d=unit(np.array([u(.36,.68),h,u(-.64,.5)]))
            side=unit(np.cross(Z,d)+Z*u(-.35,.35))
            m.leaf(a,a+d*length,side*u(.034,.055),int(rng.choice(greens[:6])),u(-.012,.034),u(.16,.42))
    return m
def grass():
    m=Mesh()
    for i in range(11):
        a=u(0,2*pi);d=xy(a);p=xy(u(0,2*pi))*u(.005,.07)
        m.leaf(p,p+d*u(.12,.84)+Z*u(.43,1.24),xy(a+pi/2)*u(.009,.032),
               int(rng.choice(greens)),u(.05,.19),.21,2,True)
    return m
def clover():
    m=Mesh()
    for i in range(4):
        a=i*2.4
        q=xy(a)*u(.14,.51)+Z*u(.54,1.)
        m.leaf(np.zeros(3),q,xy(a+pi/2)*.012,greens[0],.05,.12,2,True)
        for j in range(3):
            th=a+j*2*pi/3
            m.leaf(q,q+xy(th)*.306+Z*u(.02,.166),xy(th+pi/2)*.139,
                   greens[(j+i)%4],.025,.32,3)
    return m
def daisy():
    m=Mesh()
    q=Z+xy(u(0,6))*u(.04,.36)
    m.leaf(np.zeros(3),q,xy(u(0,6))*.008,greens[0],.038,.1,3,True)
    m.bump(q,np.array([.043,.043,.035]),pollen,8,.16)
    for j in range(13):
        a=j*2*pi/13
        m.leaf(q,q+xy(a)*u(.103,.152)+Z*u(-.028,.047),xy(a+pi/2)*.023,petal,u(.004,.018),.16)
    return m
def rock(c):
    m=Mesh()
    m.bump(np.array([0,0,.045]),np.array([1.,u(.53,.89),u(.415,.92)]),c,6,.18)
    return m
def litter(c):
    m=Mesh()
    q=np.array([1,0,.044])
    m.leaf(np.zeros(3),q,xy(pi/2)*u(.127,.231),c,u(.023,.082),.35,5)
    m.leaf(np.array([-.143,0,.041]),np.array([.432,0,.068]),xy(pi/2)*.013,twig,.013,.01,2,True)
    return m
def bounds(label):
    return [np.array(a[4]) for a in objects if a[1].startswith(label)]
def scatter(box,density,border=.035,drop=.003):
    lo,hi=box
    a=lo[:2]+border;b=hi[:2]-border
    n=int(density*np.prod(b-a))
    return np.c_[u(a,b,(n,2)),np.full(n,hi[2]-drop)]
def clustered(box,density):
    # Scatter small irregular colonies rather than a lawn-wide uniform point set.
    pts=scatter(box,density,.12)
    n=len(pts)
    a=pts.repeat(6,axis=0);a[:,:2]+=np.clip(rng.normal(0,.054,(n*6,2)),-.096,.096)
    return a
def seeds(name):
    for k,start,_,n,*_ in groups:
        if k.startswith(name):yield (V[start:start+n],L[start:start+n])
def support_data():
    # Interpolate the existing field at the soil or path. Use the light only
    # as incident energy, never as a projected screen-space colour.
    samples=[]
    for group in ['out-42','out-43','street-ground','out-41']:
        for data,rad in seeds(group):
            ok=(data[:,2]<.15)&(np.abs(data[:,0])<36)
            keep=np.where(ok)[0][::10]
            samples.append(np.c_[data[keep,:3],rad[keep,:]])
    grid=np.concatenate(samples,axis=0)
    return cKDTree(grid[:,:3]), grid[:,3:]
batches=[]
def put(name,templates,pts,size,shade=None,axis=None,pitch=None,zone=7.5,range_=15.,mobile=.38):
    if not len(pts):return
    n=len(pts)
    if shade is None:
        _,ix=support.query(pts)
        shade=ground_light[ix].copy()
        shade[:,:3]=np.clip(shade[:,:3]*.87+.025,[.042,.042,.031],[.365,.421,.515])
        shade[:,7]=np.clip(shade[:,7],.23,.93)
        # The new shoots sit above, rather than under, the original clump.
        if name in ('grass','clover','daisy'):shade[:,:3]+=[.037,.045,.028]
    sizes=u(*size,n) if isinstance(size,tuple) else size
    angle=axis if axis is not None else u(0,2*pi,n)
    tilt=pitch if pitch is not None else np.zeros(n)
    mat=np.c_[pts,sizes, np.cos(angle),np.sin(angle),np.cos(tilt),np.sin(tilt),
              shade[:,:3]*u(.73,1.27,(n,1)),shade[:,3],shade[:,4:7],shade[:,7]].astype('<f4')
    which=rng.integers(0,len(templates),n)
    for j,mesh in enumerate(templates):
        arr=mat[which==j]
        if not len(arr):continue
        key=np.floor(arr[:,0]/zone)+np.floor(arr[:,1]/zone)*100
        order=np.argsort(key)
        starts=np.r_[0,1+np.nonzero(np.diff(key[order]))[0],len(order)]
        for a,b in zip(starts,starts[1:]):
            i=order[a:b];rng.shuffle(i)
            batches.append((name,mesh,arr[i],range_,mobile))
support,ground_light=support_data()
lawns=bounds('Sod •')
beds=bounds('Flowerbed • base')
pits=bounds('Tree pit')
# The pit locations follow the actual trees. The sidewalk and the flowerbeds
# have different levels; leave a border inside the metal edge.
for name,mesh,boxes,density,size,dist,ratio in [
    ('grass',[grass() for _ in range(3)],lawns,119,(.028,.078),11.,.23),
    ('clover',[clover()],lawns,1.35,(.049,.093),10.,.48),
    ('daisy',[daisy() for _ in range(2)],lawns,.24,(.077,.132),13.,.69),
    ('clover',[clover()],beds+pits,4.15,(.033,.091),13.,.42),
    ('grass',[grass() for _ in range(3)],pits,111,(.036,.244),22.,.49),
    ('daisy',[daisy()],beds,1.17,(.069,.166),16.,.67)
    ]:
    pts=np.concatenate([(clustered(box,density) if name!='grass' else scatter(box,density,.05,.006)) for box in boxes])
    x,y,z=pts.T
    # Keep hard paths and the terrace clear at the transitions.
    good=~(((x>7.16)&(x<11.2)&(y>2.16)&(y<8.61))|((x>-6.9)&(x<7.4)&(y>8.53)&(y<10.72)))
    put(name,mesh,pts[good],size,range_=dist,mobile=ratio)
rocks=[rock(c) for c in stones]
dry=[litter(c) for c in ochres]
put('gravel',rocks,np.concatenate([scatter(box,385,.035,.002) for box in beds+pits]),(.0027,.019),zone=11.,range_=9.,mobile=.17)
put('litter',dry,np.concatenate([scatter(box,7.8,.09,-.0008) for box in beds+pits]),(.028,.082),zone=11.,range_=12.,mobile=.50)
for lo,hi in bounds('Cobbled gutter'):
    sign=1 if lo[1]>-16 else -1
    rim=hi[1]-.236 if sign==1 else lo[1]+.236
    pos=np.array([[-35,rim-.01,-.16],[35,rim+.01,hi[2]]])
    pts=scatter(pos,1400,0,.001)
    pts[:,1]-=sign*rng.exponential(.061,len(pts)).clip(0,.18)
    put('gutter grit',rocks,pts,(.003,.021),zone=14.,range_=10.,mobile=.18)
    pos=np.array([[-36,rim-.016,0.],[36,rim+.016,hi[2]]])
    pts=scatter(pos,55,0,-.001)
    pts[:,1]-=sign*u(.014,.146,len(pts))
    put('gutter leaves',dry,pts,(.021,.076),zone=12.,range_=20.,mobile=.68)
    pts=scatter(pos,115,0,.002)
    pts[:,1]-=sign*u(.002,.012,len(pts))
    pts=pts[(np.sin(pts[:,0]*2.15)>0.72)]
    put('grass',[grass()],pts,(.021,.084),range_=12.)
# Scatter the fallen leaves on top of the actual stone courses.
walks=bounds('Handcut paving')
put('fallen leaves',dry,np.concatenate([scatter(box,1.0,.055,-.0006) for box in walks]),(.026,.081),range_=13.,mobile=.62)
# Fill the bare inner branch tips on the avenue. Derive anchors and light from
# the base of existing 3D sprays in the Blender export. No camera-facing quads.
for data,rad in seeds('street-canopy'):
    leaf=np.flatnonzero(data[:,8]==266)
    # Select one point per spatial cell at true leaf bases, not in the open sky.
    all_wood=np.flatnonzero((data[:,8]==264)&(data[:,2]>2.58))
    wood=data[all_wood,:3]
    sample=wood[::5]
    k=np.rint(sample/.147).astype('i')
    _,ix=np.unique(k[:,0]+k[:,1]*4096+k[:,2]*4096**2,return_index=True)
    select_ix=all_wood[::5][ix]
    select_ix=select_ix[np.abs(data[select_ix,0])<31.]
    d,closest=cKDTree(data[leaf[::4],:3]).query(data[select_ix,:3])
    keep=(d<.72)&(u(0,1,len(d))<.68)
    ix=select_ix[keep]
    close=leaf[::4][closest[keep]]
    pv=data[ix,:3]
    direct=data[close,:3]-pv
    shade=rad[close].copy()
    shade[:,:3]*=[1.0,1.03,.96]
    shade[:,3]=np.maximum(.085,shade[:,3])
    put('shoots',[crown() for _ in range(4)],pv,(.185,.416),shade=shade,axis=np.arctan2(direct[:,1],direct[:,0])+u(-1.4,1.4,len(pv)),pitch=u(-.88,1.15,len(pv)),zone=10.,range_=42.,mobile=.21)

# Store compact shared templates and matrices. One draw per visible batch.
# Distant crowns share the same bark and UV atlas as the near street trees.
# A cluster of asymmetric recurved fronds is rooted at real exported branches.
# No impostors are rotated to face the camera.
def crown_spray():
    m=Mesh()
    for j in range(5):
        theta=j*2.4+u(-.45,.45)
        direct=unit(xy(theta)+Z*u(-.25,.93))
        side=unit(np.cross(direct,Z)+Z*u(-.78,.78))
        length=u(.68,1.19)
        width=u(.18,.35)
        start=len(m.verts)
        bend=u(.068,.186);twist=u(-.57,.57)
        for i,t in enumerate([0.,.43,1.]):
            axis=direct*length+Z*4*bend*(1-2*t)
            cross=side+Z*(twist*(.5-t))
            n=unit(np.cross(axis,cross))
            for h in (-1.,1.):
                p=direct*t*length+Z*(bend*4*t*(1-t))+h*cross*width*(.74 if i==0 else 1.)
                st=(.163+.833*t,.745+h*(.111 if not i else .229))
                if j%2:st=(.997-.77*t,.232-h*(.196 if i<2 else .117))
                m.point(p,unit(n+h*side*.12),266,*st)
            k=start+2*i
            if i:m.idx.extend([k-2,k,k-1,k-1,k,k+1])
    return m
far_mesh=[crown_spray() for _ in range(3)]
for data,rad in seeds('street-trees'):
    wood=np.flatnonzero((data[:,8]==264)&(data[:,2]>4.2))
    cells=np.rint(data[wood,:3]/.67).astype('i')
    _,idx=np.unique(cells[:,0]+cells[:,1]*1024+cells[:,2]*1024**2,return_index=True)
    keep=wood[idx]
    leaves=np.flatnonzero(data[:,8]==266)
    d,ix=cKDTree(data[leaves,:3]).query(data[keep,:3])
    use=(d<3.9)&(u(0,1,len(d))<.73)
    pv=data[keep[use],:3]
    shade=rad[leaves[ix[use]]].copy()
    shade[:,:3]=np.clip(shade[:,:3],[.06,.075,.058],[.30,.34,.42])
    shade[:,3]=np.clip(shade[:,3],.048,.33)
    put('shoots far',far_mesh,pv,(.61,1.41),shade=shade,pitch=u(-.6,.79,len(pv)),zone=18.,range_=100.,mobile=.5)

# A second, short cut of turf at foot level. Reuse a few patches across all
# lawns, and grow the individual blades out of the soil with a distance fade.
# Use an isolated generator after distributing the trees. Adjusting the
# topology of a floret cannot move any other plant or change the sun field.
rng=np.random.default_rng(77175)
u=rng.uniform
blades=[paint(c,.46,8|1024|16384) for c in [
    [.054,.106,.022],[.075,.152,.027],[.153,.201,.044],[.051,.096,.025],
    [.124,.187,.042],[.137,.197,.028],[.047,.084,.011],[.192,.218,.077],
    [.194,.159,.057],[.207,.254,.045]]]
heart=paint([.39,.118,.008],.73,8192)
saffron=paint([.83,.437,.034],.58,8192)
stem=paint([.065,.146,.025],.49,8|1024)
def turf():
    m=Mesh()
    # A few shoots grow from each tiller, with bent arcs, axial twist and
    # changing blade width. Stagger roots to break up the bare ground.
    for j in range(21):
        root=xy(u(0,2*pi))*u(.01,.96)**.5
        heading=u(0,2*pi)
        for i in range(5):
            phi=heading+2.39*i+u(-.75,.75)
            d=xy(phi);v=xy(phi+pi/2)
            height=u(.49,.96)*(1.-.082*i)
            lean=u(.05,.42)+i*.052
            width=u(.009,.028)
            base=root+xy(u(0,2*pi))*u(.009,.044)
            twist=u(-1.34,1.38);ridge=u(.13,.39)
            color=int(rng.choice(blades[:8] if i<4 else blades))
            start=len(m.verts)
            for k,t in enumerate([0.,.34,.62,.85,1.]):
                a=phi+pi/2+twist*(t-.18)
                vel=d*(2*lean*t)+Z*(height+.39*lean*(1-2*t))
                normal=unit(np.cross(vel,xy(a)))
                q=base+d*(lean*t*t)+Z*(height*t+.39*lean*t*(1-t))
                if k==4:
                    m.point(q,normal,color,.5,t)
                    b=start+2*k
                    m.idx.extend([b-2,b-1,b]);break
                for side in [-1,1]:
                    m.point(q+side*width*(1.06-.69*t**1.72)*xy(a),unit(normal+side*xy(a)*ridge),color,.5+side*.5,t)
                b=start+2*k
                if k>0:m.idx.extend([b-2,b,b-1,b-1,b,b+1])
    return m

def bellis():
    m=Mesh()
    # Follow a curved centreline from the rosette to a tilted capitulum.
    side=xy(u(0,6.28));lean=u(.054,.275)
    up=unit(Z+xy(u(0,2*pi))*u(.08,.46))
    right=unit(np.cross(up,side));forward=unit(np.cross(up,right))
    axis=lambda a: right*cos(a)+forward*sin(a)
    at=lambda t: Z*t+side*(lean*t+.092*sin(t*2.87))
    for i in range(8):
        t=i/7.
        p=at(t)
        for j in range(6):
            rad=xy(j*pi/3.)
            m.point(p+rad*(.0066-.0016*t),unit(rad-Z*lean*np.dot(side,rad)),stem,j/6,t)
            a=6*i+j;b=6*i+(j+1)%6
            if i:m.idx.extend([a-6,a,b,b,b-6,a-6])
    q=at(1)
    for i in range(9):
        a=i*2.4
        m.leaf(at(.042),xy(a)*u(.113,.243)+Z*u(.134,.29),xy(a+pi/2)*.034,greens[i%3],.042,.32,6)
    for i in range(9):
        a=i*2*pi/9
        m.leaf(q-up*.04,q+axis(a)*.055-up*.012,axis(a+pi/2)*.014,stem,.005,.21,3)
    # Cupped petals with rounded tips and a thin shadow on the underside.
    for j in range(29):
        phi=j*2.399963+u(-.07,.07)
        d=axis(phi);perp=axis(phi+pi/2)
        length=u(.096,.134)*(1.-.071*(j%2))
        width=u(.0099,.014)
        raise_by=u(-.032,.024)+.016*(j%2)
        curl=u(-.009,.016);twist=u(-.41,.41)
        start=len(m.verts)
        for k,(t,w) in enumerate([(0.,.21),(.25,.64),(.60,.87),(.84,1.),(.94,.81),(.99,.48),(1.,.055)]):
            pos=q+d*(.019+length*t)+up*(raise_by*t+4*curl*t*(1.-t)+.008*t**3)
            tangent=d*length+up*(raise_by+4*curl*(1.-2*t)+.024*t*t)
            c=unit(perp+up*twist*t)
            n=unit(np.cross(tangent,c))
            for r in [-1.,0.,1.]:
                m.point(pos+c*(r*width*w)+up*(.0026*w*r*r),unit(n-c*r*.30),petal,r*.5+.5,t)
            if k:
                for r in range(2):
                    a=start+k*3+r
                    m.idx.extend([a-3,a,a+1,a-3,a+1,a-2])
    # Two rings of golden florets break the specular silhouette of the disc.
    m.bump(q+up*.003,np.array([.038,.038,.022]),heart,14,.05)
    for i in range(49):
        r=sqrt((i+.65)/49);p=q+.036*r*axis(i*2.39996)+up*(.012+.012*(1-r*r))
        m.bump(p,np.array([.0056,.0056,.0064]),int(rng.choice([pollen,pollen,saffron,heart])),5,.09)
    return m
for old in dict.fromkeys(m for name,m,*_ in batches if name=='daisy'):
    new=bellis()
    old.verts,old.idx=new.verts,new.idx
swards=[turf() for k in range(3)]
pts=np.concatenate([scatter(box,122,.096,.0038) for box in lawns])
x,y,z=pts.T
ok=~(((x>7.13)&(x<11.22)&(y>2.11)&(y<8.66))|((x>-6.96)&(x<7.46)&(y>8.52)&(y<10.77)))
put('sward',swards,pts[ok],(.043,.086),zone=1.85,range_=3.05,mobile=.63)

def local_lights():
    # Small analytic source images only. Diffuse energy and visibility are
    # already present in the baked point/area light field.
    sources=json.loads((root/'out'/'scene.json').read_text('utf8'))['lights']
    useful=[]
    for name,kind,p,axis,power,col,r in sources:
        if not name.startswith('05') or power<=0 or r>.52 or 'upward' in name or 'Wall wash' in name:continue
        if not (-7.1<p[0]<7.7 and -1.3<p[1]<9.0):continue
        useful.append((p,max(.068,r),col,power))
    table=[]
    for level in range(2):
        choices=[k for k in useful if (k[0][2]>3.74)==(level>0)]
        for j in range(11):
            for i in range(16):
                center=np.array([i-7.5,j-1.5])
                def score(v):
                    return (np.linalg.norm(np.array(v[0][:2])-center)+.72)/sqrt(v[3])
                for p,rgb_radius,col,e in sorted(choices,key=score)[:4]:
                    table.extend([*p,rgb_radius,*col,e])
    return np.round(table,4).tolist()
def sky_openings():
    # The polished surfaces behind transparent screens also need to see the
    # windows. Precompute which apertures are visible at each floor grid point.
    panes=[];masks=[]
    yy,xx=np.mgrid[0:44,0:64]
    origins=np.stack([xx.ravel(),yy.ravel()],axis=1)*.25+[-7.875,-1.875]
    for tag,ref in [('10/',1.825),('20/',5.218)]:
        windows=[np.array(b) for g,label,_,_,b in objects
                 if g.startswith(tag) and label.startswith('Double glazing')]
        if len(windows)!=13:raise ValueError('Glass layout changed: verify portal count')
        walls=[np.array(b)[:,:2] for g,label,_,_,b in objects if g.startswith(tag)
               and (label.split('.')[0] in ['Wall','Powder room','Partition'])
               and b[0][2]<ref<b[1][2]]
        mask=np.zeros(len(origins),dtype='i')
        for j,(lo,hi) in enumerate(windows):
            ctr=(lo+hi)*.5;half=(hi-lo)*.5;normal=int(half[0]<half[1])
            width=half[normal]
            panes.extend([*ctr,float(normal),width,half[2],.86 if half[2]>1 else 1.,0.])
            delta=ctr[:2]-origins
            inv=1./np.where(abs(delta)<1.e-6,1.e-6,delta)
            visible=(np.sum(delta**2,axis=1)<12.5**2)
            for a,b in walls:
                l=(a-origins)*inv;h=(b-origins)*inv
                first=np.minimum(h,l).max(axis=1)
                end=np.maximum(h,l).min(axis=1)
                visible&=(first>end)|(first>=.996)|(end<=.024)
            mask[visible]|=1<<j
        masks.extend(mask.tolist())
    return np.round(panes,5).tolist()+masks

lamp_values=local_lights()+sky_openings()

def emit(prefix):
    template_ids={}
    records=[];templates=[]
    pieces=[]
    total=0;ntri=0
    for name,mesh,arr,dist,ratio in batches:
        if prefix:arr=arr[:round(len(arr)*ratio)]
        if not len(arr):continue
        if mesh not in template_ids:
            template_ids[mesh]=len(templates)
            v=np.array(mesh.verts,'<f4');idx=np.array(mesh.idx,'<u4')
            templates.append([len(v),len(idx)])
            pieces.extend([v.tobytes(),idx.tobytes()])
        extent=1.66*arr[:,3].max()
        mi=np.round(arr[:,:3].min(0)-extent,3).tolist()
        ma=np.round(arr[:,:3].max(0)+extent,3).tolist()
        records.append([name,template_ids[mesh],len(arr),mi,ma,dist])
        total+=len(arr);ntri+=len(mesh.idx)//3*len(arr)
    body=b''.join(pieces)+b''.join((arr[:round(len(arr)*ratio)] if prefix else arr).tobytes() for name,mesh,arr,dist,ratio in batches)
    info=json.dumps(dict(first=start,colors=palette,lights=lamp_values,templates=templates,batches=records),separators=(',',':')).encode()
    info+=b' '*((-len(info))%4)
    payload=struct.pack('<I',len(info))+info+body
    buf=gzip.compress(payload,compresslevel=5,mtime=0)
    (out/(prefix+'meadow.z')).write_bytes(buf)
    print(prefix,total,'instances',ntri,'triangles',len(records),'draws',len(buf),'bytes')
emit('')
emit('p-')
