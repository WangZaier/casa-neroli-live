"""Build static GPU triangles with metric UVs. Subdivide large surfaces for independent light samples."""
import sys,os, json, time, math, collections
from pathlib import Path
os.environ['OPENBLAS_NUM_THREADS']='1'
import numpy as np
root=Path(__file__).resolve().parents[1];out=root/'out';db=root/os.getenv('NEROLI_BUILD','.')/'assets';db.mkdir(parents=True,exist_ok=True)
items=json.loads((out/'objects.json').read_text('utf8'))
buf=np.memmap(out/'geometry.raw','u1',mode='r')
mats=json.loads((out/'palette.json').read_text('utf8'))['materials']
mid={m['name']:i for i,m in enumerate(mats)}
maps=np.array([[m['scale'][0]*math.cos(m['angle']), -m['scale'][1]*math.sin(m['angle']),m['offset'][0],
                m['scale'][0]*math.sin(m['angle']), m['scale'][1]*math.cos(m['angle']),m['offset'][1]] for m in mats],'f').reshape(-1,2,3)
def unit(a):
    return a/np.maximum(1e-9,(a*a).sum(1)**.5)[:,None]
def arr(t,n,p):return np.frombuffer(buf,t,count=n,offset=p)
# Each record is a position, a split normal, UV and surface index.
def compact(p,f,mat,uv,n,delta,plant=False):
    if not len(f):return None
    if delta:
        xyz=np.rint((p-p.min(0))/delta).astype('i8')
        k=(xyz[:,0]+(xyz[:,1]<<15)+(xyz[:,2]<<30))[f.ravel()]
    else:
        k=f.ravel().astype('i8')
    ids=np.repeat(mat,3)
    if delta==0: # Keep creases, seams and flat normals
        k=k+(ids.astype('i8')<<25)
        for i in range(3):k=k*151+np.rint(n[:,i]/385.).astype('i8')
        k=k*32771+np.rint(uv[:,0]*1100).astype('i8')
        k=k*32771+np.rint(uv[:,1]*1100).astype('i8')
    else:
        k=k+(ids.astype('i8')<<47)
    _,first,ix=np.unique(k,return_index=True,return_inverse=True)
    ix=ix.reshape(-1,3).astype('i')
    if delta:
        a,b,c=ix.T
        ok=(a!=b)&(b!=c)&(c!=a)
        ix=ix[ok]
        if len(ix)==0:return None
        if plant and len(ix)>250:
            a,b,c=np.sort(ix,axis=1).astype('i8').T
            _,keep=np.unique(a+(b<<21)+(c<<42),return_index=True)
            ix=ix[keep]
        used,rev=np.unique(ix.ravel(),return_inverse=True)
        ix=rev.reshape(-1,3).astype('i'); first=first[used]
    order=f.ravel()[first]
    surf=ids[first]
    v=np.empty((len(first),9),'f')
    v[:,:3]=p[order];v[:,3:6]=unit(n[first].astype('f'))
    v[:,6:8]=np.einsum('ijk,ik->ij',maps[surf,:,:2],uv[first])+maps[surf,:,2]
    v[:,8]=surf
    return v,ix
def refine(v,t,lim):
    # Split long edges in world space. Interpolate original UVs and normals.
    active=t;done=[]
    for _ in range(21):
        x=v[active,0:3]
        e=x[:,[1,2,0]]-x
        ss=(e*e).sum(2)
        maxlen=ss.max(1)
        area=np.linalg.norm(np.cross(e[:,0],e[:,1]),axis=1)
        hot=((maxlen>lim*lim)&(area>.198*lim*lim))|((maxlen>lim*lim*9)&(area>.087*lim*lim))
        if not hot.any():break
        done.append(active[~hot])
        rot=ss[hot].argmax(1)
        u=active[hot];r=np.arange(len(u))
        a,b,c=u[r,rot],u[r,(rot+1)%3],u[r,(rot+2)%3]
        key=np.minimum(a,b).astype('i8')+(np.maximum(a,b).astype('i8')<<32)
        _,first,inv=np.unique(key,return_index=True,return_inverse=True)
        new=inv.ravel()+len(v)
        extra=(v[a[first]]+v[b[first]])*.5
        extra[:,3:6]=unit(extra[:,3:6])
        v=np.vstack((v,extra))
        active=np.concatenate((np.column_stack((a,new,c)),np.column_stack((new,b,c)))).astype('i')
    return v,np.concatenate(done+[active],axis=0)
def deltaFor(g,name,n):
    # The blanket binding and its return layer can be closer than 9 mm.
    # Retain their split normals, seams and UVs so a shaded underside cannot
    # replace an exposed upper vertex. Applies to all four beds.
    if name.startswith(('Woven coverlet','Eiderdown','Turned-back sheet','Throw • fringe','Fold • outside edge')):return 0
    if g.startswith('40/42') or name.startswith(('Handcut paving','Paved street','Sidewalk','Kerb','Folded hem','Voile • weighted','Linen • blackout')):return 0
    if name.startswith('street_lamp_01'):return 0
    if g.startswith('50/52'):return 0
    if g.startswith('50/51'):
        if name.startswith(('tussock','G /')):return .006
        return 0
    if g.startswith('50/'):
        if name.startswith(('Street •','Road','Walk •','Paving','Curb','Parkland','Village','Sod','Tarmac','Bench')):return 0
        if name.startswith('cypress'):return .237
        if name.startswith(('Louvers','Villa • faded','Glass •','Beading','Mullion','Door casing','Oak door')):return 0
        if n>550:return .029
        return 0
    if g.startswith(('40/43','40/44','40/47','40/46 • Climbers')) or name.startswith(('Wisteria','Espalier')):
        if name.startswith('hydrangea'):return .024
        if name.startswith('G /'):return .012 if n>2100 else .006
        if name.startswith('Wisteria'):return .037
        if n>1100:return .020
        return .008 if n>130 else 0
    if name.startswith('Roman blind'):return .0065
    if name.startswith(('Voile','Folded hem')):return .0055
    if name.startswith(('Cut olive','Garden clippings','Leaf •')):return .006
    if name.startswith(('Seat • loose','Back • loose','Scatter','Sofa • padded','Pillow','Cushion','Duvet','Folded serviette','Rinsed','Washed','Bath sheet','Bolster','Rolled','Tucked')):return .007 if n>5500 else .003
    if n>37000 and 'Oak • random' not in name:return .009
    if n>7300 and 'Oak • random' not in name:return .006
    if n>3300 and ('G /' in name or 'Fibre' in name):return .004
    return 0
def decode(key,delta,g,name):
    d,N,F,tree=key
    p=arr('f',N*3,d).reshape(-1,3);d+=12*N
    f=arr('i',F*3,d).reshape(-1,3);d+=12*F
    m=arr('u2',F,d);d+=2*F
    if tree:return scan_tree(p,f,m,arr('f2',N*3,d).reshape(-1,3),delta,name)
    uv=arr('f',F*6,d).reshape(-1,2);d+=24*F
    nor=arr('i2',F*9,d).reshape(-1,3)
    if name.startswith('Voile • weighted') and N%2==0 and np.all(np.linalg.norm(p[N//2:]-p[:N//2],axis=1)<.0016):
        # This single gauze ply is an evaluated 1 mm solidify shell. Keep the
        # original midsurface and both-sided shading, rather than welding its two normals.
        take=np.max(f,axis=1)<N//2
        if take.sum()>.4*F:
            mid=.5*(p[:N//2]+p[N//2:])
            return compact(mid,f[take],m[take],uv.reshape(-1,3,2)[take].reshape(-1,2),nor.reshape(-1,3,3)[take].reshape(-1,3),0)
    if g.startswith('40/42') and name.startswith('Meadow'):
        # Only meadow blades use the three-face topology. Never thin the sod underneath.
        take=(np.arange(len(m))//3)%2==0
        return compact(p,f[take],m[take],uv.reshape(-1,3,2)[take].reshape(-1,2),nor.reshape(-1,3,3)[take].reshape(-1,3),0)
    return compact(p,f,m,uv,nor,delta,g[:2] in ['40','50'])
def append_wood(parts,faces,offset,level,material):
    """Make the fine twigs watertight in cross section. A decimator with
    many centimetres of error erased the branch between successive forks."""
    with np.load(out/'jacaranda-stems.npz') as db:
        path,size,radius=db['knots'],db['size'],db['radius']
    lo,hi=[(.119,.82),(.268,1.84),(1.18,100.)][level]
    valid=(size>=lo)&(size<hi)
    paths=path[valid];width=radius[valid];lengths=size[valid]
    rng=np.random.default_rng(91)
    for lower,upper,steps in [(0.,.272,1),(.272,.62,2),(.62,1.57,3),(1.57,1e3,6)]:
        sel=(lengths>=lower)&(lengths<upper)
        if not sel.any():continue
        track=paths[sel,::6//steps,:].copy()
        n=len(track); knots=track.shape[1]
        # Follow the bent sweep in a parallel-transport frame. Both sides of
        # every triangle are lit; no screen-facing ribbons or floating tips.
        tangent=unit(np.gradient(track,axis=1).reshape(-1,3)).reshape(n,knots,3)
        r=unit(np.cross(tangent[:,0],rng.normal(size=(n,3))))
        spine=np.zeros((n,knots,3,9),'f')
        size=np.maximum(width[sel]*1.18,np.minimum(.012+lengths[sel]*.005,[.0094,.0118,.021][level]))
        size=np.minimum(size,.041*lengths[sel]+.0033)[:,None]
        for a in range(knots):
            d=tangent[:,a]
            r=unit(r-(r*d).sum(1)[:,None]*d)
            s=unit(np.cross(d,r))
            for b in range(3):
                norm=r*math.cos(b*math.tau/3.)+s*math.sin(b*math.tau/3.)
                vv=spine[:,a,b]
                vv[:,:3]=track[:,a]+norm*size
                vv[:,3:6]=norm
                vv[:,6]=.19+.241*b
                vv[:,7]=.004+lengths[sel]*a*2.4/steps
                vv[:,8]=material
        geo=spine.reshape(-1,9)
        tris=[]
        for a in range(steps):
            for b in range(3):
                i=a*3+b;j=a*3+(b+1)%3
                tris.extend([(i,j,i+3),(j,j+3,i+3)])
        branches=(np.arange(n,dtype='i')[:,None,None]*(knots*3)+np.array(tris,'i')[None]+offset).reshape(-1,3)
        parts.append(geo);faces.append(branches);offset+=len(geo)
    return offset,paths.reshape(-1,3)

def scan_tree(p,f,m,norm,level,name):
    """Fitted stems and curved compound leaves never face the viewer."""
    jac=name.startswith('jacaranda')
    key='jacaranda_tree' if jac else 'tree_small_02'
    uv=np.load(out/(key+'-uv.npy'),mmap_mode='r')
    parts=[];faces=[];nv=0
    for z in np.unique(m):
        if 'leaves' in mats[z]['name']:
            foliage=z
            continue
        tris=np.fromfile(out/f'{key}-{z}-{level}.idx','<u4').reshape(-1,3)
        src,idx=np.unique(tris,return_inverse=True)
        v=np.empty((len(src),9),'f')
        v[:,:3]=p[src];v[:,3:6]=unit(norm[src].astype('f'))
        v[:,6:8]=uv[src];v[:,8]=z
        parts.append(v);faces.append(idx.reshape(-1,3).astype('i')+nv);nv+=len(v)
    if jac:
        from scipy.spatial import cKDTree
        nv,shoots=append_wood(parts,faces,nv,level,mid['jacaranda_tree_branches'])
        attachment=cKDTree(np.concatenate((shoots,parts[0][:,:3],parts[1][:,:3])))
        # Each chart contains an original branch tip, local axes, and size.
        # Use non-overlapping sections of the actual Jacaranda atlas. Bend each
        # spray around its own midrib instead of putting a ball of cards at the tip.
        sprays=np.load(out/'jacaranda-sprays.npy')
        rng=np.random.default_rng(312)
        n=[22900,6420,1140][level]
        rank=rng.random(len(sprays))**(1/np.clip(sprays[:,4,0],.14,.53))
        take=np.argpartition(rank,-n)[-n:]
        s,u,v,h,r=sprays[take].transpose(1,0,2)
        length=([.348,.597,1.26][level]*np.clip((r[:,0]/.28)**.56,.68,1.42))[:,None]
        width=length*rng.uniform(.402,.574,(n,1))
        low=r[:,1]<.416
        # Fold the blade slightly along its length. Material-space goes from the
        # rachis outwards, with a tapered stem that cannot expose neighbouring UVs.
        # Choose the closest stem at either end, then fit the rachis to it.
        # Air gaps at a distant LOD can otherwise read as patches of loose leaves.
        b0=s-u*length*.47;b1=s+u*length*.47
        d0,i0=attachment.query(b0);d1,i1=attachment.query(b1)
        flip=(d1<d0)[:,None]
        u=np.where(flip,-u,u);v=np.where(flip,-v,v)
        base=attachment.data[np.where(d1<d0,i1,i0)]
        toward=unit(s-base)
        u=unit(.37*u+.63*toward)
        v=unit(v-u*(u*v).sum(1)[:,None]);h=unit(np.cross(u,v))
        base-=u*.007
        bend=rng.uniform(-.12,.166,(n,1))
        twist=rng.uniform(-.36,.36,(n,1))
        faces_per=4 if level<2 else 2
        knots=[0,.46,1] if faces_per==4 else [0,1]
        stride=len(knots)*2
        rec=np.zeros((n,stride,9),'f')
        for k,b in enumerate(knots):
            centre=base+u*length*b+h*length*bend*(b*(1-b)*4)
            tan=u+h*bend*((1-2*b)*4)
            cross=v+h*twist*(b-.5)
            for l,sign in enumerate([-1,1]):
                ix=2*k+l
                side=.36 if k==0 and faces_per==4 else .50
                rec[:,ix,:3]=centre+sign*cross*width*side
                rec[:,ix,3:6]=unit(np.cross(tan,cross)+sign*v*.13)
                rec[:,ix,6]=np.where(low,.997-.774*b,.163+.833*b)
                loUV=.232-sign*(.216 if b<1 else .11)
                hiUV=.745+sign*(.102 if k==0 else .241)
                rec[:,ix,7]=np.where(low,loUV,hiUV)
                rec[:,ix,8]=foliage
        pair=np.array([[0,2,1],[1,2,3]],'i')
        local=np.concatenate([pair+2*k for k in range(len(knots)-1)])
        parts.append(rec.reshape(-1,9))
        faces.append((np.arange(n,dtype='i')[:,None,None]*stride+local[None]+nv).reshape(-1,3))
    else:
        # Distant smaller fruit trees keep the existing coverage texture.
        # Their bark and small wood still use the exact vertex UV from the scan.
        d=np.ptp(p,axis=0).max()*[.030,.055,.095][level]
        pts=p[f[m==foliage,0]]
        grid=np.rint((pts-p.min(0))/d).astype('i8')
        g=grid[:,0]+(grid[:,1]<<17)+(grid[:,2]<<34)
        _,ii=np.unique(g,return_index=True)
        rng=np.random.default_rng(23)
        s=pts[ii];n=len(ii)
        for _ in range(2):
            u=unit(rng.normal(size=(n,3)))
            v=unit(np.cross(u,rng.normal(size=(n,3))))
            rec=np.zeros((n,4,9),'f')
            a=u*rng.uniform(.43,.78,(n,1))*d
            b=v*rng.uniform(.36,.62,(n,1))*d
            rec[:,:,:3]=np.stack([s-a-b,s+a-b,s+a+b,s-a+b],axis=1)
            rec[:,:,3:6]=np.cross(u,v)[:,None,:]
            rec[:,:,6:8]=[[0,0],[1,0],[1,1],[0,1]];rec[:,:,8]=foliage
            parts.append(rec.reshape(-1,9))
            faces.append((np.arange(n,dtype='i')[:,None,None]*4+np.array([[0,1,2],[0,2,3]],'i')[None]+nv).reshape(-1,3));nv+=4*n
    return np.concatenate(parts),np.concatenate(faces)

families=collections.Counter(r[2][0] for r in items)
cache={}; manifest=[]
t0=time.time()
def groupid(g,n,lo,hi):
    r=g[:2];b=(lo+hi)*.5
    if r in ['10','20'] and g[3] in 'EFGHIJ':return r+'-'+g[3]
    if r=='40':return 'out-'+str(g[3:5])+'-'+str(int(b[1]>0))
    if g.startswith('50/52'):return 'street-furniture'
    if n.startswith('street_lamp_01'):return 'street-light'
    if g.startswith('50/51') and n.startswith('jacaranda'):return 'street-canopy'
    if g.startswith('50/51'):return 'street-ground'
    if r=='50':return 'street-'+('trees' if n.startswith(('tree_small','jacaranda')) else 'town')+str(int(b[1]>-6))
    if r=='05':return 'lamps'
    return 'shell'+r
def solve_group(group,rows):
    global nv,nf
    vl=[];fl=[];count=0
    for g,n,key,x,b in rows:
        d,N,F,tree=key
        mat=np.array(x,'f');rotation=mat[:,:3]
        if abs(np.linalg.det(rotation))<1.e-12:continue
        lo,hi=np.array(b)
        delta=deltaFor(g,n,F)
        if g.startswith('40/43') and n.split('.')[0] in ('rose','snow','blush','hydrangea','lavender','cosmos','daisy'):
            # Pink and white flowers in the front beds are viewed within a few metres.
            if lo[0]<-1.9 and lo[0]>-7.2 and -.34>lo[1]>-3.8:delta=.0029
            elif lo[1]<.0 and abs(lo[0])<7.55:delta=.0105
            else:delta=.0165
        if n.startswith('Espalier • climbing'):delta=.0064
        if tree:
            centre=(lo+hi)*.5
            if g.startswith('50/51'):delta=0 if abs(centre[0])<16 else 1
            elif g.startswith('40/44'):delta=0
            elif abs(centre[0])<19 and -25<centre[1]<-4:delta=1
            else:delta=2
        ck=(d,delta)
        if ck not in cache:
            z=decode(key,delta,g,n)
            if families[d]>1:cache[ck]=z
        else:z=cache[ck]
        if z is None:continue
        base,tri=z
        v=base.copy()
        v[:,:3]=v[:,:3]@rotation.T+mat[:,3]
        # The distant hill skirt must stay behind the terminating villas.
        if g.startswith('50/55') and n.startswith('Hillside'):v[:,:2]*=1.42
        v[:,3:6]=unit(v[:,3:6]@np.linalg.inv(rotation))
        if np.linalg.det(rotation)<0:tri=tri[:,[0,2,1]]
        if not np.isfinite(v).all():continue
        vl.append(v);fl.append(tri+count);count+=len(v)
    if not count:return
    v=np.concatenate(vl);f=np.concatenate(fl);vl.clear();fl.clear()
    start=len(f)
    lim=.11 if group.startswith(('10-','20-','shell1','shell2','lamps')) else .43 if group.startswith(('out','shell')) else 2.5
    if group.startswith(('street-town','street-ground')):
        # Give the road and near façades enough spatial samples for soft sky lighting.
        a,b,c=(v[i,:3] for i in f.T)
        approx=(a+b+c)/3
        large=(np.linalg.norm(np.cross(b-a,c-a),axis=1)>.071)&(np.abs(approx[:,0])<43)&(np.abs(approx[:,1])<37)
        if large.any():
            rest=f[~large];v,f=refine(v,f[large],.30 if group=='street-ground' else .61);f=np.vstack([f,rest])
    if not group.startswith(('street','out-45','shell30','shell35')) and 'trees' not in group and not group.startswith(('out-42','out-43','out-44','out-47')):
        above=[]
        # Subdivide in batches for cache friendliness.
        if len(f)>45000:
            a,b,c=(v[i,:3] for i in f.T)
            high=np.linalg.norm(np.cross(b-a,c-a),axis=1)>.0039*lim*lim
            f1=f[~high];v,f=refine(v,f[high],lim)
            f=np.vstack([f,f1])
        else:v,f=refine(v,f,lim)
    # Cull zero-area faces and invalid positions
    a,b,c=(v[i,:3] for i in f.T)
    area=np.linalg.norm(np.cross(b-a,c-a),axis=1)
    f=f[area>1e-11]
    if not len(f):return
    ids,remap=np.unique(f.ravel(),return_inverse=True)
    v=v[ids]; f=remap.reshape(-1,3).astype('u4')
    assert np.all(v[f[:,0],8]==v[f[:,1],8]) and np.all(v[f[:,1],8]==v[f[:,2],8])
    v.astype('<f4').tofile(vf)
    (f+nv).astype('<u4').tofile(tf)
    manifest.append([group,int(nv),int(nf),len(v),len(f),v[:,:3].min(0).tolist(),v[:,:3].max(0).tolist()])
    nv+=len(v);nf+=len(f)
    print('%6.2f'% (time.time()-t0),group, len(v),len(f),'total=',nv,nf,flush=True)
groups=collections.defaultdict(list)
for it in items:
 g,n,key,_,b=it
 lo,hi=np.array(b)
 # Keep both terminal villas as complete assemblies, right down to their
 # glazing bars. An object-size cutoff left blank façades and floating caps.
 if g.startswith('50/53') and (np.abs((lo+hi)[:2]/2)>[39,36]).any() and max(hi-lo)<14:continue
 groups[groupid(g,n,lo,hi)].append(it)
nv=nf=0
with open(out/'verts.tmp','wb') as vf,open(out/'tris.tmp','wb') as tf:
 for name in sorted(groups,key=lambda x:(not x.startswith('shell'),x)):
    solve_group(name,groups[name])
(out/'verts.tmp').replace(db/'verts.bin');(out/'tris.tmp').replace(db/'tris.bin')
(db/'groups.json').write_text(json.dumps(manifest),encoding='utf-8')
print('DONE',nv,nf,flush=True)