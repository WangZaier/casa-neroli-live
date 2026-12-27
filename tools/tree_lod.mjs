// Same trunk, fine wood and UV seams as the scan. Simplify once per source,
// independently of the instance transform so a lamp or a kerb cannot absorb a vertex.
import { MeshoptSimplifier as opt } from 'meshoptimizer'
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
const dir=fileURLToPath(new URL('../out/',import.meta.url))
const out=name=>path.join(dir,name)
const objects=JSON.parse(fs.readFileSync(out('objects.json')))
const materials=JSON.parse(fs.readFileSync(out('palette.json'))).materials
const fd=fs.openSync(out('geometry.raw'),'r')
function read(n,off,T) {
 const a=new T(n)
 if(fs.readSync(fd,a,0,a.byteLength,off)!==a.byteLength)throw Error('short tree input')
 return a
}
await opt.ready
for(const name of ['jacaranda_tree','tree_small_02']){
 const [d,n,t]=objects.find(o=>o[1].startsWith(name))[2]
 const xyz=read(n*3,d,Float32Array)
 const faces=read(t*3,d+12*n,Uint32Array)
 const mt=read(t,d+12*(n+t),Uint16Array)
 const uv=fs.readFileSync(out(name+'-uv.npy'))
 const coords=new Float32Array(uv.buffer,uv.byteOffset+uv.length-8*n,2*n)
 for(const im of new Set(mt)){
   const id=materials[im].name.split('_').at(-1)
   if(id==='leaves')continue
   const all=new Uint32Array(t*3)
   let c=0
   for(let i=0;i<t;i++)if(mt[i]===im)for(let k=0;k<3;k++)all[c++]=faces[3*i+k]
   const tri=all.subarray(0,c)
   const count=name==='jacaranda_tree'?id==='trunk'?[42400,15900,2300]:[61500,20800,1800]:id==='trunk'?[9100,3700,1100]:[10600,5300,800]
   for(let l=0;l<count.length;l++){
      let input=tri
      if(name==='jacaranda_tree'){
         const s=fs.readFileSync(out(id==='trunk'?'jacaranda-trunk.u32':'jacaranda-twigs-'+l+'.u32'))
         input=new Uint32Array(s.buffer,s.byteOffset,s.length/4)
      }
      if(name==='jacaranda_tree'&&id==='branches'){
         // Long forks remain as exact scan surfaces. Smaller stems are swept
         // along the source topology by geometry.py, never welded into fins.
         fs.writeFileSync(out(name+'-'+im+'-'+l+'.idx'),input)
         continue
      }
      const [ix,error]=opt.simplifyWithAttributes(input,xyz,3,coords,2,id==='trunk'?[.014,.014]:[.0001,.0001],null,count[l]*3, [0.039,0.11,0.64][l],['ErrorAbsolute','Prune','Sparse'])
      console.log(name,im,l,ix.length/3,error)
      if(!ix.length)throw Error(id)
      fs.writeFileSync(out(name+'-'+im+'-'+l+'.idx'),ix)
   }
 }
}
fs.closeSync(fd)