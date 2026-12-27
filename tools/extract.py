"""Read the original daylight scene in memory. Nothing is saved back to Blender."""
import sys, struct, collections, json, hashlib, os
from pathlib import Path
root=Path(__file__).resolve().parents[1]
orig=Path(os.environ.get('NEROLI_ATELIER',root.parent/'GardenHouse'/'Atelier'))
sys.path.insert(0,str(orig/'Walk'/'bake'))
from house_common import *
out=root/'out'
(out/'packed').mkdir(exist_ok=True)
open_house()
catalog=[]
slots={}
files={}
def picture(im):
    if im.name in files:return files[im.name]
    raw=im.packed_file.data if im.packed_file else Path(bpy.path.abspath(im.filepath)).read_bytes()
    name=hashlib.sha1(raw).hexdigest()[:18]
    path=out/'packed'/name
    if not path.exists():path.write_bytes(raw)
    files[im.name]=name
    return name
def matid(m):
    nm=m.name if m else 'N / Chalk • interior'
    if nm in slots:return slots[nm]
    m=m or D.materials.get(nm)
    nt=m.node_tree
    nodes=list(nt.nodes) if nt else []
    bs=next((a for a in nodes if a.type=='BSDF_PRINCIPLED'),None)
    def val(inp,fb=0.):return bs.inputs[inp].default_value if bs else fb
    def color(inp):return list(val(inp,m.diffuse_color))[:3]
    info=dict(name=nm,rgb=color('Base Color'),r=val('Roughness',.6),m=val('Metallic'),trans=val('Transmission Weight'),alpha=val('Alpha',1.),emit=color('Emission Color'),strength=val('Emission Strength'),sheen=val('Sheen Weight'),coat=val('Coat Weight'),scale=[1,1],angle=0.,offset=[0.,0.],tint=[1,1,1],amt=1.,normal=1.,ratio=[1,0],mono=False,gl=False)
    for x in nodes:
        lb=x.label
        if x.type=='TEX_IMAGE' and x.image:
            n=x.image.name.lower()
            key=None
            if lb=='BASE COLOR' or 'Albedo' in lb or lb.startswith('The Met') or 'diff' in n or 'albedo' in n:key='base'
            elif 'opacity' in lb.lower() or 'alpha' in n:key='mask'
            elif 'ough' in lb or 'rough' in n or 'METALLIC ROUGHNESS' in lb:key='rough'
            elif 'ormal' in lb or 'NORMAL MAP' in lb or 'nor' in n:key='nor'
            elif 'EMISS' in lb:key='em'
            elif 'base' not in info:key='base'
            if key:info[key]=picture(x.image)
            if lb=='BASE COLOR':info['gl']=True
        elif x.type=='MAPPING' and ('Repeat' in lb or not info['angle']):
            info['scale']=list(x.inputs['Scale'].default_value[:2]);info['angle']=x.inputs['Rotation'].default_value[2];info['offset']=list(x.inputs['Location'].default_value[:2])
        elif x.type=='MIX_RGB' and lb.startswith('Tint'):
            info['amt']=x.inputs[0].default_value
            info['rgb']=list(x.inputs[1].default_value[:3])
        elif x.type=='VECT_MATH' and lb=='Reflectance':
            info['tint']=list(x.inputs[1].default_value)
        elif x.type=='RGBTOBW' and lb=='Pigment value': info['mono']=True
        elif x.type=='MATH' and lb=='Surface finish':info['ratio']=[x.inputs[1].default_value,x.inputs[2].default_value]
        elif x.type=='NORMAL_MAP':info['normal']=x.inputs[0].default_value
    info['scale']=[float(v) for v in info['scale']]
    if 'Archive •' in nm:info.update(scale=[1,1],offset=[0,0],angle=0.,normal=.12,tint=[1,1,1],amt=1.)
    if info['gl']:info.update(scale=[1,1],offset=[0,0],angle=0.,amt=1.)
    slots[nm]=len(catalog);catalog.append(info)
    return slots[nm]
for ob in S.objects:
    if not ob.hide_render and ob.type in ('MESH','FONT','CURVE'):
        for sl in ob.material_slots:matid(sl.material)
matid(None)
sky=picture(S.world.node_tree.nodes['Sky HDR • 4K'].image)
world=S.world.node_tree.nodes
env={'im':sky,'strength':world['Skylight'].inputs['Strength'].default_value,'tint':list(world['Sky tint'].inputs[1].default_value),'angle':world['Orientation'].inputs['Rotation'].default_value[2]}
(out/'palette.json').write_text(json.dumps(dict(materials=catalog,files=files,sky=env),ensure_ascii=False),encoding='utf8')
say('FINISHES',len(catalog),len(files),env)
if 'materials' in args:sys.exit(0)
def get(seq,field,num,dtype='f'):
    a=np.empty((len(seq),num),dtype)
    if len(a):seq.foreach_get(field,a.ravel())
    return a
# Local metre meshes are stored once per instance family, with independent 4x4 transforms.
deps=C.evaluated_depsgraph_get()
listing=[];grp=collections.Counter();tri=collections.Counter();unique={};done=set()
with (out/'geometry.tmp').open('wb') as binary:
 for layer in S.collection.children:
    role=layer.name[:2]
    if role not in {'05','10','11','15','20','21','30','35','40','50'}:continue
    for sub in layer.children or [layer]:
        group=role+'/'+sub.name
        for o in sub.all_objects:
            if o in done or o.type not in ('MESH','FONT','CURVE') or o.hide_render or not o.visible_camera:continue
            done.add(o)
            name=label(o)
            if name.startswith(('Rug • cross stitch','Twisted wool','Tile • brushed joint')):continue
            oe=o.evaluated_get(deps)
            b=np.array([list(oe.matrix_world@Vector(v)) for v in oe.bound_box])
            lo=b.min(0);hi=b.max(0);mid=(lo+hi)*.5
            if (hi<[-54,-48,-6]).any() or (lo>[54,46,32]).any():continue
            if (hi-lo).max()<.0025:continue
            if role in ('50','40') and (abs(mid[0])>30 or abs(mid[1])>29) and (hi-lo).max()<.75:continue
            mats=tuple(matid(sl.material) for sl in o.material_slots) or (matid(None),)
            ma=np.asarray(oe.matrix_world,'f')
            shared=(o.data.name_full,mats,o.type) if not len(o.modifiers) and o.type=='MESH' else (o.name_full,)
            key=unique.get(shared)
            if key is None:
                own=oe.type!='MESH'
                mesh=oe.to_mesh() if own else oe.data
                if not mesh or not len(mesh.loop_triangles):
                    if own:oe.to_mesh_clear()
                    continue
                tree=name.startswith(('tree_small_02','jacaranda_tree'))
                v=get(mesh.vertices,'co',3)
                planes=get(mesh.loop_triangles,'vertices',3,'i')
                m=get(mesh.loop_triangles,'material_index',1,'i')
                m=np.take(np.array(mats,'u2'),m.ravel(),mode='clip')
                d=binary.tell()
                v.tofile(binary);planes.tofile(binary);m.tofile(binary)
                if not tree:
                    loops=get(mesh.loop_triangles,'loops',3,'i')
                    uv=mesh.uv_layers.active
                    if uv and len(uv.data):
                        tcoords=get(uv.data,'uv',2);tc=tcoords[loops.ravel()]
                    else:tc=np.zeros((len(planes)*3,2),'f')
                    tc.astype('<f4',copy=False).tofile(binary)
                    cn=get(mesh.corner_normals,'vector',3)
                    if len(cn):norm=cn[loops.ravel()]
                    else:norm=get(mesh.vertices,'normal',3)[planes.ravel()]
                    np.rint(np.clip(norm,-1,1)*32767).astype('<i2').tofile(binary)
                    del tc,loops,norm,cn
                else:
                    get(mesh.vertices,'normal',3).astype('<f2').tofile(binary)
                key=[d,len(v),len(planes),int(tree)]
                unique[shared]=key
                del v,planes,m
                if own:oe.to_mesh_clear()
            listing.append([group,o.name,key,ma[:3].tolist(),[lo.tolist(),hi.tolist()]])
            tri[group]+=key[2];grp[group]+=1
        say('EXTRACT',group,grp[group],tri[group],binary.tell()//2**20)
(out/'geometry.tmp').replace(out/'geometry.raw')
(out/'objects.json').write_text(json.dumps(listing,ensure_ascii=False,separators=(',',':')),encoding='utf8')
say('GEOMETRY',len(listing),len(unique),sum(tri.values()))
