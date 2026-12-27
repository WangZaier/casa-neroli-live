"""Read per-vertex split UVs from the linked tree assets; leave the authored scene unchanged."""
from pathlib import Path
import os, bpy, numpy as np, json
root=Path(__file__).resolve().parents[1]
orig=Path(os.environ.get('NEROLI_ATELIER',root.parent/'GardenHouse'/'Atelier'))
dst=root/'out'
bpy.ops.wm.open_mainfile(filepath=str(orig/'Casa_Neroli_Atelier.blend'),load_ui=False,use_scripts=False)
def read(attr,field,num,dtype='f'):
    a=np.empty(len(attr)*num,dtype)
    attr.foreach_get(field,a)
    return a.reshape(-1,num)
rows=json.loads((dst/'objects.json').read_text('utf8'))
raw=np.memmap(dst/'geometry.raw','u1',mode='r')
for genus in ['jacaranda_tree','tree_small_02']:
    _,n,(off,nv,nf,_),_,bbox=next(r for r in rows if r[1].startswith(genus))
    me=bpy.data.objects[n].data
    assert len(me.vertices)==nv and len(me.loop_triangles)==nf
    assert np.max(abs(np.frombuffer(raw,'f',count=nv*3,offset=off).reshape(-1,3)-read(me.vertices,'co',3)))<1.e-5
    faces=read(me.loop_triangles,'vertices',3,'i')
    assert np.array_equal(np.frombuffer(raw,'i',count=nf*3,offset=off+nv*12).reshape(-1,3),faces)
    loops=read(me.loop_triangles,'loops',3,'i')
    uv=read(me.uv_layers.active.data,'uv',2)
    flat=uv[loops.ravel()]
    data=np.zeros((nv,2),'f')
    data[faces.ravel()]=flat
    err=np.max(abs(data[faces.ravel()]-flat),axis=1)
    print('ORIGINAL TREE',n,'UV',np.min(flat,0),np.max(flat,0),'seams',np.sum(err>.0001), 'corners',len(flat),flush=True)
    if (err>.0001).any():
        ix=np.flatnonzero(err>.0001)
        np.savez(dst/(genus+'-seams.npz'),idx=ix,uv=flat[ix])
    np.save(dst/(genus+'-uv.npy'),data)
