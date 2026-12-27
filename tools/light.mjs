// Denoise on the surface. Edges across object/normal/UV seams are intentionally not linked.
import fs from 'node:fs'
const data=(p,T=Float32Array)=>{const b=fs.readFileSync(p);return new T(b.buffer,b.byteOffset,b.byteLength/T.BYTES_PER_ELEMENT)}
const vertices=data('assets/verts.bin'),index=data('assets/tris.bin',Uint32Array),source=data('out/irradiance.bin')
const n=vertices.length/9, target=new Float32Array(n*8),div=new Float32Array(n)
if(n*8!==source.length)throw Error('illumination length')
const tables=JSON.parse(fs.readFileSync('assets/surfaces.json','utf8'))
for(let i=0;i<n;i++){
 const k=i*8,mat=vertices[i*9+8],r=tables.materials[mat]
 const l=Math.max(source[k+4],source[k+5],source[k+6])
 if(l>.13){
  const cap=r[7]>.6?.155:.80,scale=(.13+cap*(1-Math.exp(-((l-.13)/cap))))/l
  for(let j=4;j<=6;j++)source[k+j]*=scale
 }
}
const scale=Float32Array.from(tables.materials,r=>r[12]&8?.12:r[7]>.6?.32:.61)
function add(a,b){
 const x=a*9,y=b*9
 const dp=vertices[x+3]*vertices[y+3]+vertices[x+4]*vertices[y+4]+vertices[x+5]*vertices[y+5];
 if(dp<.75)return;
 const dx=vertices[x]-vertices[y],dy=vertices[x+1]-vertices[y+1],dz=vertices[x+2]-vertices[y+2]
 const k=(dp-.75)*4/(1+195*(dx*dx+dy*dy+dz*dz))
 div[a]+=k;div[b]+=k
 for(let j=0;j<8;j++){
   target[8*a+j]+=k*source[8*b+j]
   target[8*b+j]+=k*source[8*a+j]
 }
}
for(let pass=0;pass<4;pass++){
 target.fill(0);div.fill(0)
 for(let i=0;i<index.length;i+=3){
   let a=index[i],b=index[i+1],c=index[i+2]
   add(a,b);add(b,c);add(c,a)
 }
 for(let i=0;i<n;i++){
   if(!div[i])continue
   let k=scale[vertices[i*9+8]]*Math.min(1,div[i]/2.8)
   for(let t=0;t<8;t++){
      let a=(t===3||t===7)?.23*k:k;
      let j=8*i+t;
      source[j]=source[j]*(1-a)+a*target[j]/div[i]
   }
 }
 console.log('Diffuse pass',pass+1)
}
fs.writeFileSync('assets/illumination.bin',source)
