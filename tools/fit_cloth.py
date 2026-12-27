"""Recover the thin fabric plies from the original evaluated Blender meshes.
A 1.6 mm napkin cannot safely share the voxel weld used on the furniture.
Build a private WebGPU extension, leaving the WebGL and native data intact.
"""
from pathlib import Path
import json, gzip, struct
import numpy as np
from scipy.spatial import cKDTree
root=Path(__file__).resolve().parents[1]
out=root/'out';a=root/'assets'
raw=np.memmap(out/'geometry.raw','u1',mode='r')
v=np.memmap(a/'verts.bin','<f4',mode='r').reshape(-1,9)
li=np.memmap(a/'illumination.bin','<f4',mode='r').reshape(-1,8)
materials=json.loads((out/'palette.json').read_text('utf8'))['materials']
items=json.loads((out/'objects.json').read_text('utf8'))
groups=json.loads((a/'groups.json').read_text('utf8'))
cloth={g:[] for g in ['10-F','10-I','10-J','20-E','20-G','20-I','20-J']}
def keep(g):
    if g=='10-F':return [42,23]
    if g in ('10-J','20-E','20-G'):return [54]
    return [187,188,23,101,9,49]
def arr(off,n,d):
    return np.frombuffer(raw,d,count=n,offset=off)
def unit(p):
    return p/np.linalg.norm(p,axis=1,keepdims=True).clip(1.e-8)
def decode(g,key,A,title):
    off,n,nf,_=key
    mids=arr(off+12*(n+nf),nf,'<u2')
    if not np.any(np.isin(mids,keep(g))):return
    pos=arr(off,3*n,'<f4').reshape(-1,3)
    tri=arr(off+12*n,nf*3,'<u4').reshape(-1,3)
    uv=arr(off+12*n+14*nf,6*nf,'<f4').reshape(-1,3,2)
    normals=arr(off+12*n+38*nf,9*nf,'<i2').reshape(-1,3,3)/32767.
    inside=np.isin(mids,keep(g))
    # Keep closed hems. Use a two-sided, fitted neutral surface for the
    # large woven sheets. The simulated solve already contains all folds.
    if n>9000 and n%2==0 and np.max(np.linalg.norm(pos[n//2:]-pos[:n//2],axis=1))<.006:
        front=tri.max(axis=1)<n//2
        if front.sum()>.41*nf:
            inside=inside&front
            pos=(pos[:n//2]+pos[n//2:])*.5
    mid=np.repeat(mids[inside],3)
    flat=tri[inside].ravel()
    tex=uv[inside].reshape(-1,2)
    ns=normals[inside].reshape(-1,3)
    # Retain each face's material boundary and its actual weave UV.
    code=flat.astype('i8')*512+mid
    if title.startswith('Cabochon • stone'):
        # The floor assembly also contained plaster slot 9. Use the same
        # polished stone response on those light tiles, retain the navy insets.
        mid[mid==9]=101
    if np.all(np.isin(mid,[101,49])) and title.startswith(('Cabochon','Wall • handmade tile')):
        # Preserve flat polished faces independently of the original rounded
        # tile shoulders. Only snap truly axis-aligned, non-degenerate facets.
        corners=pos[tri[inside]]
        face=unit(np.cross(corners[:,1]-corners[:,0],corners[:,2]-corners[:,0]))
        flat_face=np.max(abs(face),axis=1)>.99994
        ns=ns.copy().reshape(-1,3,3)
        ns[flat_face]=face[flat_face,None,:]
        ns=ns.reshape(-1,3)
    if np.all(np.isin(mid,[23,101,49])):
        for dim in range(3):code=code*47+np.rint(ns[:,dim]*19.).astype('i8')
    for k in range(2):
        code=code*4099+np.rint(tex[:,k]*1500).astype('i8')
    _,ix,indices=np.unique(code,return_index=True,return_inverse=True)
    p=pos[flat[ix]]@A[:,:3].T+A[:,3]
    N=unit(ns[ix]@np.linalg.inv(A[:,:3]))
    mids=mid[ix];uv=tex[ix].copy()
    for m in np.unique(mids):
        use=mids==m
        r=materials[m];theta=r['angle'];x,y=r['scale']
        mat=np.array([[x*np.cos(theta),-y*np.sin(theta)],[x*np.sin(theta),y*np.cos(theta)]])
        uv[use]=uv[use]@mat.T+r['offset'][:2]
    return np.c_[p,N,uv,mids].astype('f'),indices.reshape(-1,3)
for collection,title,key,A,_ in items:
    g=collection[:4].replace('/','-')
    if g not in cloth:continue
    data=decode(g,key,np.array(A),title)
    if data is not None:cloth[g].append(data)
def pack(q,indices,light,g,offset):
    center=(q[:,:3].max(0)+q[:,:3].min(0))*.5
    sc=max(.024,np.abs(q[:,:3]-center).max())/32762.
    xyz=np.empty((len(q),4),'<i2')
    xyz[:,:3]=np.rint((q[:,:3]-center)/sc)
    xyz[:,3]=q[:,8]
    normals=np.zeros((len(q),4),'u1')
    normals[:,:3]=np.rint((q[:,3:6]*.5+.5).clip(0,1)*255)
    lum=np.rint((light*np.array([.415,.415,.415,1,.55,.55,.55,1])).clip(0,1)**.45*255).astype('u1')
    desc=dict(g='weave-'+g,clear=False,n=len(q),i=indices.size,start=offset,min=q[:,:3].min(0).tolist(),max=q[:,:3].max(0).tolist(),center=center.tolist(),scale=float(sc))
    return desc, b''.join(x.tobytes() for x in (xyz,normals,q[:,6:8].astype('<f2'),lum,indices.astype('<u4')))
# Form the flatware along each original place setting. The underside of
# the handle and the arch of the fork touch the 1.260 m tabletop.
def place_settings(V,L):
    fixtures=[a for a in items if a[0].startswith('10/F') and a[1].startswith('Cutlery • handle')]
    necks=np.array([a[3] for a in items if a[0].startswith('10/F') and a[1].startswith('Fork • neck')])[:,:,3]
    top=(V[:,2]>1.25)&(V[:,2]<1.275)&(V[:,1]>4.9)&(V[:,1]<6.9)&np.isin(V[:,8],[28,117])
    tree=cKDTree(V[top,:3]);samples=L[top]
    for _,_,_,transform,_ in fixtures:
        mat=np.array(transform)
        fork=np.min(np.linalg.norm(necks-mat[:,3],axis=1))<.096
        p=[];f=[]
        def sweep(rows,material=28,n=16,exp=.78):
            o=len(p)
            theta=np.linspace(0,np.pi*2,n,endpoint=False)
            w=np.sign(np.cos(theta))*np.abs(np.cos(theta))**exp
            h=np.sign(np.sin(theta))*np.abs(np.sin(theta))**exp
            profile=np.array(rows)
            points=[]
            for y,x,z,width,height in profile:
                points.append(np.stack([x+width*w,np.full(n,y),z+height*h],1))
            points=np.array(points)
            dr=np.roll(points,-1,axis=1)-np.roll(points,1,axis=1)
            normals=np.cross(np.gradient(points,axis=0),dr)
            normals=unit(normals.reshape(-1,3))@mat[:,:3].T
            pos=points.reshape(-1,3)/1000.
            pos[:,0]+=(-.011 if fork else .011)
            pos[:,2]-=.00445
            pos=pos@mat[:,:3].T+mat[:,3]
            p.extend(np.c_[pos,normals,pos[:,:2],np.full(len(pos),material)])
            for row in range(len(rows)-1):
                for c in range(n):
                    i=o+n*row+c;j=o+n*row+(c+1)%n
                    f.extend([[i,i+n,j],[j,i+n,j+n]])
            end=o+n*(len(rows)-1)
            for c in range(1,n-1):
                f.extend([[o,o+c,o+c+1],[end,end+c+1,end+c]])
        sweep([(-59,0,3.51,.16,.28),(-58,0,3.51,4.,1.91),(-55,0,3.51,7.3,3.13),
               (-49,0,3.52,8.18,3.48),(-39,0,3.6,8.33,3.59),(-21,0,3.82,7.81,3.41),
               (5,0,4.05,6.06,2.96),(30,0,4.25,4.98,2.69),(46,0,4.7,4.07,2.52),
               (54,0,5.1,4.23,2.52),(56,0,5.1,4.67,2.69),(57,0,5.1,4.47,2.61),
               (58.3,0,5.1,4.68,2.85),(60,0,5.1,4.37,2.56)])
        if fork:
            sweep([(59,0,5.,4.18,2.44),(69,0,4.,3.32,1.91),(75,0,3.12,3.67,1.63),
                   (82,0,1.81,5.57,1.33),(87,0,1.41,8.24,1.28),(92,0,1.23,10.47,1.19),
                   (95,0,1.46,11.4,1.28),(98,0,1.87,11.65,1.12)],exp=.49)
            for a0 in [-1.5,-.5,.5,1.5]:
                sweep([(96,a0*5.81,1.64,2.74,1.16),(99,a0*6.37,1.91,2.28,1.08),
                       (103,a0*6.36,2.34,1.66,.93),(116,a0*6.27,4.25,1.41,.86),
                       (128,a0*6.1,5.1,1.13,.67),(135,a0*5.84,5.23,.78,.62),
                       (137,a0*5.77,5.33,.06,.12)],n=10,exp=.62)
        else:
            sweep([(59,0,5.,4.23,2.38),(66,0,4.03,4.95,1.83),(74,1.3,2.86,7.47,1.16),
                   (83,2.28,2.03,9.87,1.05),(102,2.58,1.43,10.47,1.04),(124,2.34,1.14,10.92,.94),
                   (140,1.85,1.09,10.76,.91),(153,.02,1.23,9.71,.82),(162,-2.36,1.61,7.84,.74),
                   (167,-4.76,1.79,4.84,.58),(169,-5.72,1.86,.38,.27)],117,18,.38)
        verts=np.asarray(p,'f')
        _,ids=tree.query(verts[:,:3],k=6)
        lux=samples[ids].mean(1)
        yield verts,np.array(f),lux

def make():
    parts=[];headers=[];offset=0
    for group,base,_,n,*rest in groups:
        if not cloth.get(group):continue
        V=v[base:base+n];L=li[base:base+n]
        if group=='10-F':
            for vv,idx,lighting in place_settings(V,L):
                hdr,buf=pack(vv,idx,lighting,group,offset)
                hdr['flatware']=True
                headers.append(hdr);parts.append(buf);offset+=len(buf)
        keep0=np.isin(V[:,8],[x for x in keep(group) if x not in (23,101,49,9)])
        src=V[keep0];lux=L[keep0]
        # Select exposed samples and diffuse the baked illumination along the
        # sheet, without carrying dark back-surface samples across the weave.
        valid=(lux[:,7]>.22)&(lux[:,:3].sum(axis=1)>.016)
        if valid.sum()<16:valid[:]=True
        tree=cKDTree(src[valid,:3]);samples=lux[valid]
        if 23 in keep(group):
            panel=(V[:,8]==23)
            # Only smooth the irradiance on parallel faces; never average across
            # perpendicular mouldings or into the shadow on the back of the door.
            chars=V[panel,:6]*[1,1,1,.159,.159,.159]
            panel_tree=cKDTree(chars)
            panel_lux=L[panel]
        if 101 in keep(group):
            stone=np.isin(V[:,8],[101,9,49])
            tile_lux=L[stone]
            tile_tree=cKDTree(V[stone,:3])
            tile_axes=cKDTree(V[stone,:6]*[1,1,1,.11,.11,.11])
        for vertices,indices in cloth[group]:
            if np.all(np.isin(vertices[:,8],[101,49])):
                # Surface orientation separates faces. Include nearby edge
                # samples where only a rounded edge survived the first weld.
                dist,idx=tile_axes.query(vertices[:,:6]*[1,1,1,.11,.11,.11],k=14)
                w=np.exp(-((dist-dist[:,:1])/.075)**2)
                aligned=np.einsum('ij,ijk->ik',w/w.sum(1)[:,None],tile_lux[idx])
                d,ix=tile_tree.query(vertices[:,:3],k=24)
                w=1/(.014+d)
                local=np.einsum('ij,ijk->ik',w/w.sum(1)[:,None],tile_lux[ix])
                light=.24*local+.76*aligned
                height=vertices[:,2]-(.48 if group=='10-I' else 3.83)
                if height.max()<.025 and height.min()>-.01:
                    # Blend the incident light across neighbouring tiles, not
                    # their surface colours. Keep the dark stone cabochons.
                    reference=(vertices[:,5]>.99)&(height>.007)
                    if reference.any():
                        d,k=cKDTree(vertices[reference,:2]).query(vertices[:,:2],k=48)
                        w=np.exp(-.5*(d/.242)**2)
                        avg=np.einsum('ij,ijk->ik',w/w.sum(1)[:,None].clip(1.e-8),light[reference][k])
                        light=avg*.82+.18*light
                header,buf=pack(vertices,indices,light,group,offset)
                headers.append(header);parts.append(buf);offset+=len(buf)
                continue
            if np.all(vertices[:,8]==23):
                p=vertices[:,:6]*[1,1,1,.159,.159,.159]
                dist,idx=panel_tree.query(p,k=30)
                gathered=panel_lux[idx]
                weights=np.exp(-(dist/.072)**2)
                weights[:,0]+=.4
                weights/=weights.sum(axis=1,keepdims=True)
                light=np.einsum('ij,ijk->ik',weights,gathered)
                # Restore shadow gradients from a low-frequency fit on the
                # largest flat panels, preserving edge roll-off and thin beads.
                if np.ptp(vertices[:,:3],axis=0).min()>=.025:
                    for direction in range(3):
                        for sign in [-1,1]:
                            ok=sign*vertices[:,3+direction]>.997
                            if ok.sum()<4:continue
                            span=vertices[ok,:3]
                            x=np.delete(span,direction,axis=1)
                            M=np.c_[x-x.mean(0),np.ones(len(x))]
                            pred=M@np.linalg.lstsq(M,light[ok],rcond=None)[0]
                            light[ok]=.19*light[ok]+.81*pred
                header,buf=pack(vertices,indices,light,group,offset)
                headers.append(header);parts.append(buf);offset+=len(buf)
                continue
            dist,ids=tree.query(vertices[:,:3],k=23)
            vals=samples[ids]
            w=1/(dist+.012)
            w/=np.sum(w,axis=1,keepdims=True)
            light=np.einsum('ij,ijk->ik',w,vals)
            if group=='10-F':
                # Very thin surfaces are lit by the kitchen or dining room.
                above=vertices[:,1]<7.18
                facing=np.abs(vertices[:,3:6])
                room=np.where(above[:,None],[.129,.119,.105,0,.095,.061,.035,.87],[.076,.065,.051,0,.049,.036,.023,.70])
                light=.54*light+.46*room
                light[:,:3]*=(.80+.17*facing[:,1:2]+.21*facing[:,2:3])
            if group in ('10-I','20-I','20-J'):
                light[:,7]=np.clip(light[:,7],.35,1)
            header,buf=pack(vertices,indices,light,group,offset)
            headers.append(header);parts.append(buf);offset+=len(buf)
    meta=json.dumps(dict(replace={k:keep(k) for k in cloth if cloth[k]},mesh=headers),separators=(',',':')).encode()
    meta+=b' '*((-len(meta))%4)
    data=gzip.compress(struct.pack('<I',len(meta))+meta+b''.join(parts),compresslevel=5,mtime=0)
    (a/'chunks'/'weave.z').write_bytes(data)
    print('Recovered',len(headers),'fitted surfaces,',sum(h['i']//3 for h in headers),'triangles,',len(data),'bytes')
make()
