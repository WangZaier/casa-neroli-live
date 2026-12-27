// Retain small disconnected parts that ordinary error-based LOD tends to prune.
// This is a separate mobile manifest so existing downloads remain consistent.
// Keep coordinates, texture IDs, light fields and quantization exactly aligned.
import path from 'node:path'
import fs from 'node:fs'
import {gunzipSync,gzipSync} from 'node:zlib'
const root=path.resolve(process.env.NEROLI_BUILD||'.','assets','chunks')
const file=name=>path.join(root,name)
const read=name=>JSON.parse(fs.readFileSync(file(name),'utf8'))
const original=read('index.json').mesh
const mobile=read('p-index.json')
const words=d=>{
 const raw=gunzipSync(fs.readFileSync(file(d.file+'.z')))
 if(raw.length!==24*d.n+4*d.i)throw Error('Bad data: '+d.file)
 return new Uint32Array(raw.buffer,raw.byteOffset,raw.byteLength/4)
}
function merge(d,p,protectedIds){
 const a=words(d)
 if(!a.subarray(0,2*d.n).some((v,i)=>i%2&&protectedIds.has(v>>>16)))return
 const b=words(p)
 const n=d.n+p.n
 const ids=new Uint32Array(n),rev=new Uint32Array(n),ix=new Uint32Array(d.i+p.i)
 let k=0,z=0
 for(const [v,m,base,high] of [[b,p,0,false],[a,d,p.n,true]]){
   for(let i=m.n*6;i<v.length;i+=3){
     const mat=v[2*v[i]+1]>>>16
     if(high!==protectedIds.has(mat))continue
     for(let j=i;j<i+3;j++){
       const q=base+v[j]
       if(!ids[q]){rev[k]=q;ids[q]=++k}
       ix[z++]=ids[q]-1
     }
   }
 }
 if(k<1||z<3)return
 const raw=new Uint32Array(6*k+z)
 for(let i=0;i<k;i++){
   const idx=rev[i],high=idx>=p.n
   const v=high?a:b,m=high?d.n:p.n,j=idx-(high?p.n:0)
   raw[2*i]=v[2*j];raw[2*i+1]=v[2*j+1]
   raw[2*k+i]=v[2*m+j];raw[3*k+i]=v[3*m+j]
   raw[4*k+2*i]=v[4*m+2*j];raw[4*k+2*i+1]=v[4*m+2*j+1]
 }
 raw.set(ix.subarray(0,z),6*k)
 if(k>=d.n&&z>=d.i){Object.assign(p,d);return}
 p.n=k;p.i=z;p.file='p-fitted-'+d.file
 fs.writeFileSync(file(p.file+'.z'),gzipSync(raw,{level:5,mtime:0}))
}
for(const [i,d] of original.entries()){
 const p=mobile.mesh[i],g=d.g
 if(p.g!==g||p.scale!==d.scale||d.center.some((v,j)=>p.center[j]!==v))throw Error('Mismatched LOD for '+g)
 if(g==='lamps'||g.startsWith('out-44')){Object.assign(p,d);continue}
 if(g.startsWith('street')||g.startsWith('out-4')&&!/^out-4[56]/.test(g))continue
 const keep=new Set([62,64,118,119,133,134,137,138,178,184,241,242,244,247])
 if(g==='shell15')keep.add(19)
 // Sconces are part of the façade, including the scrollwork and the glass.
 if(g==='shell10')for(const j of [19,27,28,32])keep.add(j)
 if(/^(10-[EIJ]|20-[EGIJ])$/.test(g))for(const j of [19,126,127])keep.add(j)
 if(/^(10-[EIJ]|20-[EIJ])$/.test(g))keep.add(28)
 // A decimated tile at this scale can consist entirely of bevel vertices.
 // Retain the planar faces and boundary normals of the glazed courses.
 if(/^(10-I|20-[IJ])$/.test(g))for(const j of [32,45,46,49,100,101,186])keep.add(j)
 if(g==='10-F')for(const j of [11,12,13,14,15,16,17,28,117,126,39,130])keep.add(j)
 merge(d,p,keep)
}
mobile.profile='phone'
fs.writeFileSync(file('p-fitted.json'),JSON.stringify(mobile))
console.log('Portable details',mobile.mesh.reduce((n,d)=>n+d.i/3,0),'triangles')
