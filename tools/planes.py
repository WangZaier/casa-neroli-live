"""Average only irradiance on the SAME plane. Preserve albedo, sun visibility and fine normals.
Run once after light.mjs on an export; faces touching at a hard edge never share a kernel.
"""
import json,os
import numpy as np
from pathlib import Path
from scipy.spatial import cKDTree
root=Path(__file__).resolve().parents[1]/os.getenv('NEROLI_BUILD','.')/'assets'
V=np.memmap(root/'verts.bin',mode='r',dtype='f').reshape(-1,9)
L=np.memmap(root/'illumination.bin',mode='r+',dtype='f').reshape(-1,8)
G=json.loads((root/'groups.json').read_text())
for g,v,i,n,f,*_ in G:
    if not g.startswith(('shell','10-','20-','street-town')):continue
    p=V[v:v+n]
    m=(p[:,8]==9)|(p[:,8]==20)
    if g.startswith('street'):m|=(p[:,8]>=209)&(p[:,8]<=212)
    sel=np.flatnonzero(m&(np.max(np.abs(p[:,3:6]),axis=1)>.9994))
    if len(sel)<32:continue
    normals=np.rint(p[sel,3:6]).astype('i4')
    a=abs(normals).argmax(axis=1)
    key=np.rint(np.take_along_axis(p[sel,:3],a[:,None],1).ravel()*500).astype('i8')+((normals@np.array([1,4,16])+22)<<21)+(p[sel,8].astype('i8')<<30)
    order=np.argsort(key);blocks=np.split(sel[order],np.where(np.diff(key[order]))[0]+1)
    for sub in blocks:
        if len(sub)<36:continue
        xy=p[sub,:3]
        xyz,rev=np.unique(np.round(xy,4),axis=0,return_inverse=True)
        if len(xyz)<25:continue
        rev=rev.ravel()
        light=L[v+sub].copy()
        energy=np.zeros((len(xyz),8),'f')
        np.add.at(energy,rev,light)
        energy/=np.bincount(rev)[:,None]
        tree=cKDTree(xyz)
        dist,idx=tree.query(xyz,k=min(68,len(xyz)),workers=3)
        width=.15 if g.startswith('street') else .087
        kernel=np.exp(-.5*(dist/width)**2)
        kernel/=kernel.sum(axis=1)[:,None]
        smooth=np.einsum('ij,ijk->ik',kernel.astype('f'),energy[idx])
        mix=np.array([.87,.87,.87,0,.78,.78,.78,.4],'f')
        L[v+sub]=light+(smooth[rev]-light)*mix
    print(g,len(sel))
L.flush()
