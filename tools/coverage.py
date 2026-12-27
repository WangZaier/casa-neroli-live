import numpy as np,json,os
from pathlib import Path
a=Path(__file__).resolve().parents[1]/os.getenv('NEROLI_BUILD','.')/'assets'
v=np.memmap(a/'verts.bin',dtype='f4',mode='r').reshape(-1,9)
f=np.memmap(a/'tris.bin',dtype='u4',mode='r').reshape(-1,3)
m=json.loads((a/'surfaces.json').read_text('utf8'))['materials']
anyhit=np.array([int((r[12]&(1|2|4|16))!=0 or max(r[4:7])>0) for r in m],'u1')
with open(a/'coverage.bin','wb') as out:
 for b in range(0,len(f),200000):
    anyhit[v[f[b:b+200000,0],8].astype('i')].tofile(out)
print(len(v),len(f),anyhit.sum())