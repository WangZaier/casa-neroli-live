import {preserveSprays} from './foliage.mjs'
// Alternative geometry for lower memory tablets and phones. All regions share
// coordinates and material slots with the workstation version.
import {MeshoptSimplifier as simplify} from 'meshoptimizer'
import fs from 'node:fs'
import {gunzipSync,gzipSync} from 'node:zlib'
import path from 'node:path'
const root=path.resolve(process.env.NEROLI_BUILD||'.','assets','chunks')
const bin=s=>fs.readFileSync(path.join(root,s))
const save=(s,data)=>fs.writeFileSync(path.join(root,s),data)
const pack=(s,data)=>save(s,gzipSync(data,{level:4}))
const demote=(buf,width,normal=false)=>{
 const out=Buffer.alloc(buf.length/4)
 const s=new Uint8Array(buf.buffer,buf.byteOffset,buf.byteLength)
 for(let i=0,j=0;i<buf.length;i+=width*8){
    for(let x=0;x<width;x+=2){
      const k=i+4*x,q=k+4*width
      for(let c=0;c<4;c++){
         const value=s[k+c]+s[k+c+4]+s[q+c]+s[q+c+4]
         out[j++]=normal?(value+2)>>2:Math.min(255,(value+2)>>2)
      }
    }
 }
 return out
}
const meta=JSON.parse(bin('index.json'))
const motion=gunzipSync(bin('motion.z'))
const counts=new Uint32Array(motion.buffer,motion.byteOffset,meta.mesh.length)
let mem=0,faces=0,offset=counts.byteLength

await simplify.ready
for(const [i,d] of meta.mesh.entries()){
 const raw=gunzipSync(bin(d.file+'.z')),n=d.n
 const src=new Uint32Array(raw.buffer,raw.byteOffset,raw.length/4)
 const pos=new Int16Array(raw.buffer,raw.byteOffset,d.n*4)
 const full=src.subarray(6*n)
 const lo=counts[i]?new Uint32Array(motion.buffer,motion.byteOffset+offset,counts[i]):null
 offset+=4*counts[i]
 const isHouse=d.g.startsWith('shell')
 const lawn=d.g.startsWith('out-42'),bloom=d.g.startsWith('out-43'),street=d.g.startsWith('street')
 const protect=d.g==='street-furniture'||d.g.startsWith('out-41')||d.g==='shell35'||(d.g==='shell15'&&!d.clear)
 let idx=lo&&!protect&&!d.clear?lo:full
 const avenue=d.g==='street-canopy',prop=d.g==='street-light'||d.g==='street-furniture'
 const target=prop?.25:avenue?.215:d.clear?.19:street?.125:lawn?.16:bloom?.13:(isHouse?.225:.113)
 if(lawn){
   const choice=new Uint32Array(idx.length)
   let m=0
   for(let j=0;j<idx.length;j+=3){
     if(pos[4*idx[j]+3]!==213 && ((j/9|0)%3)!==0)continue
     choice[m++]=idx[j];choice[m++]=idx[j+1];choice[m++]=idx[j+2]
   }
   if(m>0)idx=choice.subarray(0,m)
 }else if(!protect&&idx.length>5000&&idx.length>target*full.length*1.12){
   const xyz=new Float32Array(n*3)
   for(let j=0;j<n;j++)for(let c=0;c<3;c++)xyz[3*j+c]=pos[4*j+c]*d.scale
   const [next]=simplify.simplify(idx,xyz,3,3*Math.floor(target*full.length/3),prop?.009:avenue?.029:d.clear?.0036:street?.075:isHouse?.021:bloom?.016:.025,(isHouse||d.clear)?['ErrorAbsolute','LockBorder']:['ErrorAbsolute','Prune'])
   if(next.length)idx=next
 }
 if(avenue||d.g.startsWith('street-trees'))idx=preserveSprays(full,idx,pos)
 // Index sizes are 32-bit on disk to work with the WebGL 2 fallback as well.
 const map=new Uint32Array(n),ids=new Uint32Array(n),indices=new Uint32Array(idx.length)
 let entries=0
 for(let j=0;j<idx.length;j++){
    const ix=idx[j]
    if(j%3&&pos[ix*4+3]!==pos[idx[j-j%3]*4+3])throw Error('material mismatch on '+d.file)
    let v=map[ix]
    if(!v){ids[entries]=ix;v=map[ix]=++entries}
    indices[j]=v-1
 }
 const dst=new Uint32Array(6*entries+idx.length)
 for(let j=0;j<entries;j++){
   const k=ids[j]
   dst[2*j]=src[2*k];dst[2*j+1]=src[2*k+1]
   dst[2*entries+j]=src[2*n+k];dst[3*entries+j]=src[3*n+k]
   dst[4*entries+2*j]=src[4*n+2*k];dst[4*entries+2*j+1]=src[4*n+2*k+1]
 }
 dst.set(indices,6*entries)
 d.file='p-'+d.file;d.n=entries;d.i=idx.length
 pack(d.file+'.z',dst);mem+=dst.byteLength;faces+=idx.length/3
 if(i%50===0)console.log(i,d.g,faces)
}
if(offset!==motion.byteLength)throw Error('inconsistent motion data')
meta.profile='phone';meta.version=6;save('p-index.json',JSON.stringify(meta))
console.log({mem,faces,mesh:meta.mesh.length})
pack('p-base.z',demote(bin('base.bin'),512))
pack('p-detail.z',demote(bin('detail.bin'),256,true))
// High-resolution source planes are available for the original fabrics, wall
// plasters, rugs, hardwoods and paving stones. Avoid enlarging the other layers.
const slots=JSON.parse(fs.readFileSync(path.join(root,'../surfaces.json'))).materials
const img=fs.readFileSync(path.join(root,'../textures.bin'))
const high=[],normal=[]
for(const m of slots)if(m[14]===1024){
  const s=m[13]*4,z=1024*1024*4
  high.push(img.subarray(s,s+z));normal.push(demote(img.subarray(s+z,s+2*z),1024,true))
}
save('fine-color.bin',Buffer.concat(high));save('fine-detail.bin',Buffer.concat(normal))
console.log('Source resolution layers',high.length)