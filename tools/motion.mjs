import {preserveSprays} from './foliage.mjs'
// Produce one compact index stream for motion. Positions, normals, UVs and irradiance stay shared.
import {MeshoptSimplifier as simplify} from 'meshoptimizer'
import fs from 'node:fs'
import path from 'node:path'
import {gzipSync,gunzipSync} from 'node:zlib'
const p=path.resolve(process.env.NEROLI_BUILD||'.','assets/chunks')
const tbl=JSON.parse(fs.readFileSync(path.join(p,'index.json')))
await simplify.ready
const output=[],register=[]
let lo=0,hi=0,total=0
const stat=new Map()
for(const d of tbl.mesh){
 const raw=gunzipSync(fs.readFileSync(path.join(p,d.file+'.z'))),b=raw.buffer,off=raw.byteOffset
 const pos=new Int16Array(b,off,d.n*4),normal=new Uint8Array(b,off+d.n*8,d.n*4)
 const light=new Uint8Array(b,off+d.n*16,d.n*8),index=new Uint32Array(b,off+d.n*24,d.i)
 const xyz=new Float32Array(d.n*3),attr=new Float32Array(d.n*5)
 const house=d.g.startsWith('shell'),street=d.g.startsWith('street-'),flower=d.g.startsWith('out-43')||d.g.startsWith('out-47')||d.g.startsWith('out-46'),lawn=d.g.startsWith('out-42')
 for(let i=0;i<d.n;i++){
    for(let k=0;k<3;k++){
       xyz[3*i+k]=pos[4*i+k]*d.scale
       attr[5*i+k]=normal[4*i+k]/127.5-1
    }
    attr[5*i+3]=(light[8*i]+light[8*i+1]+light[8*i+2])/765
    attr[5*i+4]=light[8*i+4]/255
 }
 const avenue=d.g==='street-canopy',prop=d.g==='street-light'||d.g==='street-furniture'
 const target=prop?.70:avenue?.62:house?.28:street?.38:flower?.22:.16
 let next=index
 if(lawn){
    const small=new Uint32Array(d.i)
    let n=0
    for(let i=0;i<d.i;i+=3){
       const mat=pos[4*index[i]+3]
       if(mat!==213 && ((i/9|0)%3)!==0)continue
       small[n++]=index[i];small[n++]=index[i+1];small[n++]=index[i+2]
    }
    next=small.subarray(0,n)
 }else if(d.i>2100){
    const error=prop?.003:avenue?.013:house?.016:street?.044:flower?.014:.026
    const weight=flower?.0014:.006
    const options=house||prop?['ErrorAbsolute','LockBorder']:['ErrorAbsolute','Prune']
    const [small]=simplify.simplifyWithAttributes(index,xyz,3,attr,5,[weight,weight,weight,.027,.028],null,3*Math.floor(d.i*target/3),error,options)
    if(small.length<.91*d.i&&small.length>0)next=small
 }
 if(avenue||d.g.startsWith('street-trees'))next=preserveSprays(index,next,pos)
 const g=d.g.split('-')[0];if(!stat.has(g))stat.set(g,[0,0])
 const val=stat.get(g);val[0]+=d.i/3;val[1]+=next.length/3
 if(next!==index){
    // Validate that every simplification kept triangles on one material.
    let wrong=0
    for(let z=0;z<next.length;z+=3){
      const m=pos[next[z]*4+3]
      if(m!==pos[next[z+1]*4+3]||m!==pos[next[z+2]*4+3])wrong++
    }
    if(wrong)throw Error('mixed materials in '+d.file+' '+wrong)
    output.push(Buffer.from(next.buffer,next.byteOffset,next.byteLength));total+=next.length
 }
 register.push(next===index?0:next.length)
 hi+=d.i;lo+=next.length
}
const data=Buffer.concat([Buffer.from(new Uint32Array(register).buffer),...output])
fs.writeFileSync(path.join(p,'motion.z'),gzipSync(data,{level:2}))
console.log(stat)
console.log({full:hi/3,motion:lo/3,bytes:data.byteLength,entries:register.length,changed:output.length})