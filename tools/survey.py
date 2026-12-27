from pathlib import Path
import sys,collections,json,os
root=Path(__file__).resolve().parents[1]
orig=root.parent/'GardenHouse'/'Atelier'
sys.path.insert(0,str(orig/'Walk'/'bake'))
from house_common import *
open_house()
r={}
deps=C.evaluated_depsgraph_get()
grouped=collections.defaultdict(lambda:collections.Counter())
used=collections.Counter()
samples={}
kind=collections.Counter()
images={}
for rootC in S.collection.children:
 for sub in rootC.children or [rootC]:
  name=rootC.name[:2]+'/'+sub.name
  for o in sub.all_objects:
   if o.hide_render:continue
   kind[o.type]+=1
   if o.type=='LIGHT':
    pos=o.matrix_world.translation
    a=o.data;r.setdefault('lights',[]).append([o.name,a.type,list(pos),list(o.matrix_world.to_3x3()@Vector((0,0,-1))),a.energy,list(a.color),getattr(a,'size',getattr(a,'shadow_soft_size',0))])
    continue
   if o.type not in ('MESH','CURVE','FONT'):continue
   oe=o.evaluated_get(deps)
   count=len(oe.data.loop_triangles) if oe.type=='MESH' else 0
   grouped[name][o.name.split('.')[0]]+=count
   key=o.name.split('.')[0]
   if key not in samples:
    samples[key]=[o.name,o.data.name, count,o.type,[s.material.name if s.material else '' for s in o.material_slots],list(map(lambda x:round(x,2),where(o))),list(map(lambda x:round(x,2),o.dimensions)),o.visible_camera]
   for s in o.material_slots:
    if s.material:used[s.material.name]+=max(1,count)
r['mats']={}
for nm,n in used.most_common():
 m=D.materials[nm]
 a=next((x for x in m.node_tree.nodes if x.type=='BSDF_PRINCIPLED'),None) if m.node_tree else None
 def val(s):
  v=s.default_value
  try:return list(v)
  except:return v
 def data(s):
  return [val(s),s.links[0].from_node.name if s.is_linked else None]
 r['mats'][nm]=[n,list(m.diffuse_color),{k:data(a.inputs[k]) for k in ('Base Color','Metallic','Roughness','Alpha','Transmission Weight','Emission Strength')} if a else None,[[x.label,x.name,x.image.name] for x in m.node_tree.nodes if x.type=='TEX_IMAGE' and x.image] if m.node_tree else []]
r['samples']=samples
r['groups']=grouped
r['kinds']=kind
r['imgs']={im.name:[im.filepath,len(im.packed_file.data) if im.packed_file else 0] for im in D.images}
r['world']=[(n.name,n.type,n.label) for n in S.world.node_tree.nodes]
r['view']=[S.view_settings.exposure,S.view_settings.view_transform,S.view_settings.look]
(root/'out'/'scene.json').write_text(json.dumps(r,ensure_ascii=False,indent=1),encoding='utf8')
for g,co in grouped.items():print(g,sum(co.values()),co.most_common(2))
print('DONE',len(used),len(r['lights']),len(D.images),kind,r['view'])
