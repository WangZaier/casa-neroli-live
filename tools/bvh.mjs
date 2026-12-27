// Static binned surface area tree, laid out for stackless traversal in GLSL.
import fs from 'node:fs'
import {gzipSync} from 'node:zlib'
import path from 'node:path'
if(process.env.NEROLI_BUILD)process.chdir(path.resolve(process.env.NEROLI_BUILD))
const mobile=process.argv.includes('--mobile')
const prefix=mobile?'p-':''
const src=fs.readFileSync(mobile?'out/secondary-mobile.bin':'out/secondary.bin')
const t=new Uint32Array(src.buffer,src.byteOffset,src.length/4),count=t.length/12
if(count>=0x1000000)throw Error('secondary mesh is too large')
const index=new Int32Array(count),min=new Int32Array(count*3),max=new Int32Array(count*3)
const nodes=new Uint32Array(count*2*4),ord=new Uint32Array(t.length)
for(let k=0;k<count;k++){
  index[k]=k
  const i=k*12
  let a=t[i],b=t[i+1],c=t[i+2],z=t[i+3],h=t[i+4]
  min[3*k]=Math.min(a&65535,b&65535,c&65535);max[3*k]=Math.max(a&65535,b&65535,c&65535)
  min[3*k+1]=Math.min(a>>>16,b>>>16,c>>>16);max[3*k+1]=Math.max(a>>>16,b>>>16,c>>>16)
  min[3*k+2]=Math.min(z&65535,z>>>16,h&65535);max[3*k+2]=Math.max(z&65535,z>>>16,h&65535)
}
let size=0,leaves=0,deepest=0
const bins=12
const weight=new Int32Array(bins),aabb=new Int32Array(6*bins),pref=new Float64Array(bins)
const area=(x,y,z)=>(x*40)*(y*45)+(y*45)*(z*16)+(z*16)*(x*40)
const low=new Int32Array(3),high=new Int32Array(3),lo=new Int32Array(3),hi=new Int32Array(3)
const expand=(x,y)=>x|(y<<16)
function split(first,last,depth){
 const k=size++,i=k*4,n=last-first
 deepest=Math.max(deepest,depth)
 let x=65535,y=65535,z=65535,X=0,Y=0,Z=0
 lo.fill(131071);hi.fill(0)
 for(let j=first;j<last;j++){
   const u=index[j]*3
   x=Math.min(x,min[u]);y=Math.min(y,min[u+1]);z=Math.min(z,min[u+2])
   X=Math.max(X,max[u]);Y=Math.max(Y,max[u+1]);Z=Math.max(Z,max[u+2])
   for(let ax=0;ax<3;ax++){
     const c=min[u+ax]+max[u+ax]
     lo[ax]=Math.min(lo[ax],c);hi[ax]=Math.max(hi[ax],c)
   }
 }
 nodes[i]=expand(x,X);nodes[i+1]=expand(y,Y);nodes[i+2]=expand(z,Z)
 if(n<=4){
   nodes[i+3]=(n<<24)|first;leaves++;return
 }
 const unsplit=area(X-x,Y-y,Z-z)
 let best=Infinity,cut=0,axis=-1
 for(let ax=0;ax<3;ax++){
    if(hi[ax]===lo[ax])continue
    weight.fill(0);aabb.fill(65535,0,bins*3);aabb.fill(0,bins*3)
    const scale=(bins-.00001)/(hi[ax]-lo[ax]),bias=lo[ax]
    for(let j=first;j<last;j++){
      const u=index[j]*3,b=((min[u+ax]+max[u+ax]-bias)*scale)|0,p=b*3
      ++weight[b]
      for(let m=0;m<3;m++){
        aabb[p+m]=Math.min(aabb[p+m],min[u+m])
        aabb[p+3*bins+m]=Math.max(aabb[p+3*bins+m],max[u+m])
      }
    }
    function extend(b){
      const j=b*3
      low[0]=Math.min(low[0],aabb[j]);low[1]=Math.min(low[1],aabb[j+1]);low[2]=Math.min(low[2],aabb[j+2])
      high[0]=Math.max(high[0],aabb[j+bins*3]);high[1]=Math.max(high[1],aabb[j+bins*3+1]);high[2]=Math.max(high[2],aabb[j+bins*3+2])
      return area(high[0]-low[0],high[1]-low[1],high[2]-low[2])
    }
    let qty=0
    low.fill(65535);high.fill(0)
    for(let b=0;b<bins-1;b++){
       qty+=weight[b];pref[b]=qty*extend(b)
    }
    low.fill(65535);high.fill(0);qty=0
    for(let b=bins-1;b>0;b--){
       qty+=weight[b];const cost=qty*extend(b)+pref[b-1]
       if(cost<best&&qty>0&&qty<n){best=cost;axis=ax;cut=b/scale+bias}
    }
 }
 if(n<=8&&best>=unsplit*(n-1.6)){nodes[i+3]=(n<<24)|first;leaves++;return}
 let p=first,q=last
 if(axis>=0){
   while(p<q){
     const id=index[p],v=id*3+axis
     if(min[v]+max[v]<cut)p++
     else{index[p]=index[--q];index[q]=id}
   }
 }
 if(p===first||p===last||depth>36)p=first+(n>>1)
 split(first,p,depth+1);split(p,last,depth+1)
 nodes[i+3]=size // escape link
}
console.time('sort')
split(0,count,1)
for(let j=0;j<count;j++)for(let k=0;k<12;k++)ord[j*12+k]=t[index[j]*12+k]
console.timeEnd('sort')
console.log({count,size,leaves,deepest})
function pack(file,array){
 const w=4096*4
 const output=new Uint32Array(Math.ceil(array.length/w)*w)
 output.set(array)
 fs.writeFileSync('assets/chunks/'+file+'.z',gzipSync(output,{level:1}))
}
pack(prefix+'tree',nodes.subarray(0,size*4))
pack(prefix+'reflect',ord)
fs.writeFileSync('assets/chunks/'+prefix+'tree.json',JSON.stringify({nodes:size,triangles:count}))