"""Baked acceleration data for tracing secondary rays on the browser's GPU.
Only secondary geometry is simplified. Geometry coordinates remain metric; two separate
light fields permit changing the state of interior lighting without rebuilding the tree.
"""
from pathlib import Path
import json, os, sys, time, numpy as np
mobile = "--mobile" in sys.argv
R=Path(__file__).resolve().parents[1]/os.getenv("NEROLI_BUILD","."); A=R/'assets'; dest=R/'out'
V=np.memmap(A/'verts.bin',dtype='<f4',mode='r').reshape(-1,9)
I=np.memmap(A/'tris.bin',dtype='<u4',mode='r').reshape(-1,3)
L=np.memmap(A/'illumination.bin',dtype='<f4',mode='r').reshape(-1,8)
G=json.loads((A/'groups.json').read_text('utf8'))
M=json.loads((A/'surfaces.json').read_text('utf8'))
flags=np.array([r[12] for r in M['materials']],dtype='i')
low=np.array([-20,-25,-2.],'f');hi=np.array([20,20,14.],'f');ratio=65535/(hi-low)
def geo(g,vs,fs,n,nt,*bounds):
    p=V[vs:vs+n];f=I[fs:fs+nt]-vs
    ix=p[:,8].astype('i')
    use=(flags[ix]&1)==0
    use&=np.all((p[:,:3]>low)&(p[:,:3]<hi),1)
    f=f[use[f].all(axis=1)]
    if not len(f):return
    # Cluster in 3D within each material, keeping original texture coordinates.
    # Separate the tiny props, specular highlights and area emitters from the shell.
    d=(.158 if g.startswith('street') else .095 if g.startswith('out') else
        .16 if g in ('shell11','shell21','shell30') else .049 if g.startswith('shell') else .023 if g=='lamps' else .043)
    if g.startswith('out-42'):
        f=f[ix[f[:,0]]==213] # the sod remains in reflections, even below the individual blades
    scale=np.full(n,d,'f')
    if not g.startswith(('out','street')):
        scale[(ix==64)|(ix==28)|(ix==270)]=.013
        scale[(ix==53)]=.021
        scale[(ix==20)|(ix==9)|(ix==23)|(ix==29)|(ix==30)]=.025
    if g in ('street-furniture','street-light'):scale[:]=.034
    if mobile:
        if g.startswith('street'):scale[:]=.44
        elif g.startswith('out'):scale[:]=.26
        elif g=='lamps':scale[:]=.067
        elif g.startswith('shell'): scale*=2.6
        else:scale*=3.1
    x,y,z=np.rint((p[:,:3]-low)/scale[:,None]).astype('i8').T
    key=x+(y<<16)+(z<<32)+(ix.astype('i8')<<48)
    _,idx,mapper=np.unique(key,return_index=True,return_inverse=True)
    sub=mapper.ravel()[f]
    a,b,c=sub.T
    sub=sub[(a!=b)&(b!=c)&(a!=c)]
    if not len(sub):return
    a,b,c=np.sort(sub,1).T
    _,first=np.unique(a+(b<<21)+(c<<42),return_index=True)
    sub=sub[first];j=idx[sub]+vs
    p=V[j];l=L[j]
    keep=(np.linalg.norm(np.cross(p[:,1,:3]-p[:,0,:3],p[:,2,:3]-p[:,0,:3]),axis=1)>4e-6)
    p=p[keep];l=l[keep]
    if not len(p):return
    # Two rgba32ui texels hold all three quantised coordinates, UVs, material
    # and alpha test. The last texel carries the direct and indirect terms.
    a=np.empty((len(p),12),'<u4');q=np.rint((p[:,:,:3]-low)*ratio).astype('<u4')
    a[:,:3]=q[:,:,0]|(q[:,:,1]<<16);a[:,3]=q[:,0,2]|(q[:,1,2]<<16)
    mid=p[:,0,8].astype('u4')
    a[:,4]=q[:,2,2]|(mid<<16)|(((flags[mid]&4)!=0).astype('u4')<<31)
    a[:,5:8]=np.array(p[:,:,6:8],'<f2',order='C').view('<u4').reshape(-1,3)
    def color(z):
        return np.ascontiguousarray(np.rint(np.clip(z*.2,0,1)**.45*255.),dtype='u1').view('u4').reshape(z.shape[:-1])
    lit=l[:,:,:3]+l[:,:,3,None]*np.array(M['sun']['radiance'],'f')+0.009
    a[:,8:11]=color(np.concatenate([lit,np.zeros_like(lit[:,:,0:1])],axis=-1))
    lum=l[:,:,4:7].mean(1)*.83
    a[:,11]=color(np.c_[lum,np.zeros(len(lum))])
    return a
n=0
with (dest/('secondary-mobile.bin' if mobile else 'secondary.bin')).open('wb') as out:
 for group in G:
    x=geo(*group)
    if x is not None:
        x.tofile(out);n+=len(x)
        print(group[0],len(x),n,flush=True)
print('TRIANGLES FOR WEB RAYS',n)