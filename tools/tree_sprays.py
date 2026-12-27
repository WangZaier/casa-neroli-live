"""Group the real scan by connected stems / sprays, before expanding instances."""
from pathlib import Path
import json
import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components, dijkstra
out=Path(__file__).resolve().parents[1]/'out'
rows=json.loads((out/'objects.json').read_text('utf8'))
d,n,t,_=next(r[2] for r in rows if r[1].startswith('jacaranda_tree'))
raw=np.memmap(out/'geometry.raw','u1',mode='r')
p=np.frombuffer(raw,'f',count=n*3,offset=d).reshape((-1,3))
tri=np.frombuffer(raw,'i',count=t*3,offset=d+n*12).reshape((-1,3))
mt=np.frombuffer(raw,'u2',count=t,offset=d+12*(n+t))
for k in np.unique(mt):
    f=tri[mt==k]
    if k==265:
        # This particular scan has a second coincident, reverse-wound bark shell.
        # Cull only after checking exact positions of **all** triangle corners.
        _,keys=np.unique(p[f.ravel()],axis=0,return_inverse=True)
        a,b,c=np.sort(keys.reshape(-1,3).astype('i8'),axis=1).T
        _,first=np.unique(a+(b<<21)+(c<<42),return_index=True)
        f[np.sort(first)].tofile(out/'jacaranda-trunk.u32')
        continue
    i,idx=np.unique(f,return_inverse=True)
    a=idx.reshape(-1,3)
    data=coo_matrix((np.ones(a.size,'i1'),(a.ravel(),a[:,[1,2,0]].ravel())),shape=(len(i),len(i)))
    groups,ids=connected_components(data,directed=False)
    order=np.argsort(ids,kind='stable')
    offsets=np.r_[0,np.flatnonzero(np.diff(ids[order]))+1]
    ordered=i[order];xyz=p[ordered]
    size=np.linalg.norm(np.maximum.reduceat(xyz,offsets,axis=0)-np.minimum.reduceat(xyz,offsets,axis=0),axis=1)
    if k==264:
        group_size=size[ids[a[:,0]]]
        for j,minimum in enumerate([.82,1.84,100.]):
            f[group_size>=minimum].tofile(out/f'jacaranda-twigs-{j}.u32')
        # Recover arclength on the scan's components. Distance along the mesh
        # keeps the elbows of a twig even where its silhouette turns back.
        graph=data.tocsr().astype('f');graph.data[:]=1
        rows=np.repeat(np.arange(graph.shape[0]),np.diff(graph.indptr))
        graph.data[:]=np.linalg.norm(p[i[rows]]-p[i[graph.indices]],axis=1)
        graph.data[:]=np.maximum(graph.data,1.e-6)
        def field(q):
            return dijkstra(graph,directed=False,indices=q,min_only=True)[order]
        dist=field(order[offsets])
        ends=np.maximum.reduceat(dist,offsets)
        tags=ids[order]
        index=np.minimum.reduceat(np.where(dist>=ends[tags],np.arange(len(order)),len(order)),offsets)
        along=field(order[index])
        span=np.maximum.reduceat(along,offsets)
        t=along/np.maximum(span[tags],1.e-7)
        def totals(values):
            return np.add.reduceat(values,offsets,axis=0)
        # Fit knots and radius in planes normal to the recovered growth path.
        knots=[]
        for frac in np.linspace(.0,1.,7):
            w=np.exp(-.5*((t-frac)/.075)**2).astype('f')
            centre=totals(w[:,None]*xyz)/np.maximum(totals(w)[:,None],1.e-9)
            knots.append(centre)
        knots=np.stack(knots,axis=1)
        axis=knots[:,-1]-knots[:,0]
        axis/=np.maximum(np.linalg.norm(axis,axis=1)[:,None],1.e-8)
        lengths=np.linalg.norm(np.diff(knots,axis=1),axis=2).sum(1)
        delta=xyz-knots[tags,np.rint(t*6).astype('i')]
        width=np.linalg.norm(np.cross(delta,axis[tags]),axis=1)
        rad=totals(width)/np.diff(np.r_[offsets,len(order)])
        # Extend ends by the measured radius to overlap the parent wood.
        knots[:,0]+=(knots[:,0]-knots[:,1])*.57
        knots[:,-1]+=(knots[:,-1]-knots[:,-2])*.57
        np.savez(out/'jacaranda-stems.npz',knots=knots,size=size,radius=rad,span=lengths)
        print('Bough statistics',np.round(np.quantile(rad,[.25,.5,.75,.9,.999]),5),flush=True)
    else:
        uv=np.load(out/'jacaranda_tree-uv.npy')[ordered]
        starts=np.r_[offsets,len(order)]
        # Recover the direction and curvature of every real spray from its own
        # deformed UV chart. No camera-facing quads or randomly oriented trees.
        sprays=np.empty((groups,5,3),'f')
        count=np.diff(starts)
        for sz in np.unique(count):
            sel=np.where(count==sz)[0]
            ix=offsets[sel,None]+np.arange(sz)[None,:]
            s=uv[ix]
            st=s-s.mean(1,keepdims=True)
            v=xyz[ix];centre=v.mean(1)
            m=np.linalg.pinv(st)@(v-centre[:,None])
            dx=m[:,0];dy=m[:,1]
            u=dx/np.maximum(1.e-6,np.linalg.norm(dx,axis=1)[:,None])
            h=np.cross(u,dy);h=h/np.maximum(1.e-6,np.linalg.norm(h,axis=1)[:,None])
            w=np.cross(h,u)
            # Follow natural growth even where the scanned UV runs in reverse.
            rev=(s[:,:,1].mean(1)<.29)
            sprays[sel,0]=centre;sprays[sel,1]=np.where(rev[:,None],-u,u)
            sprays[sel,2]=np.where(rev[:,None],-w,w);sprays[sel,3]=h
            area=np.linalg.norm(np.cross(v[:,1]-v[:,0],v[:,2]-v[:,0]),axis=1)
            sprays[sel,4]=np.stack((size[sel],s[:,:,1].mean(1),area),axis=1)
        assert np.isfinite(sprays).all()
        np.save(out/'jacaranda-sprays.npy',sprays)
    print('Scan components',k,groups,flush=True)
