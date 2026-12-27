// Build a self-contained static folder. No access to the local RTX server is
// needed, even when served by a host which sends no Content-Encoding on .z.
import path from 'node:path'
import fs from 'node:fs'
import {build} from 'esbuild'
import {gzipSync} from 'node:zlib'
import {fileURLToPath} from 'node:url'
const project=fileURLToPath(new URL('../',import.meta.url))
process.chdir(project)
const hosted=process.argv.includes('--site')
const dir=hosted?'public-site':'mobile-site'
for(const rel of ['', 'scene','views'])fs.mkdirSync(path.join(dir,rel),{recursive:true})
const put=(rel,src)=>fs.writeFileSync(path.join(dir,rel),src)
const moveCopy=(from,to)=>fs.copyFileSync(from,path.join(dir,to))
const data=path.join(process.env.NEROLI_BUILD||'.','assets','chunks')+'/'
await import('./portable-detail.mjs')
const parts={}
const chunkSize=8*1024*1024
// A ZIP or a static host must work without server-side gzip configuration.
// Keep mesh members intact. Gzip raw textures in independently retryable pieces.
function asset(name,buffer){
 const gzip=hosted&&/^(?:base|detail|fine-color|fine-detail|env)\.bin$/.test(name)
 if(!hosted||(!gzip&&buffer.length<=chunkSize)){
   parts[name]=buffer.length
   put('scene/'+name,buffer)
   return
 }
 const entry=parts[name]={size:buffer.length,gzip,parts:[]}
 for(let start=0;start<buffer.length;start+=chunkSize){
   const slice=buffer.subarray(start,start+chunkSize)
   const file=name+'-'+entry.parts.length+'.bin'
   const block=gzip?gzipSync(slice,{level:5}):slice
   entry.parts.push([file,block.length,start,slice.length])
   put('scene/'+file,block)
 }
}
function packed(prefix){
 const manifest=JSON.parse(fs.readFileSync(data+(prefix?'p-fitted.json':'index.json'),'utf8'))
 let pack=1,bytes=0,total=0,blocks=[]
 function flush(){
  if(!bytes)return
  asset(prefix+'bundle'+pack+'.bin',Buffer.concat(blocks))
  total+=bytes;blocks=[];bytes=0;pack++
 }
 for(const d of manifest.mesh){
  const blob=fs.readFileSync(data+d.file+'.z')
  if(bytes&&bytes+blob.byteLength>5*1024*1024)flush()
  d.pack=prefix+'bundle'+pack+'.bin';d.start=bytes;d.bytes=blob.byteLength
  bytes+=d.bytes;blocks.push(blob)
 }
 flush()
 asset(prefix+'index.json',Buffer.from(JSON.stringify(manifest)))
 console.log(prefix?'Phone':'Desktop',manifest.mesh.reduce((n,x)=>n+x.i/3,0),'triangles,',total,'mesh bytes')
}
packed('p-')
if(hosted)packed('')
const assets=['mat.bin','env.bin','p-tree.z','p-tree.json','p-reflect.z','p-base.z','p-detail.z','p-meadow.z','weave.z']
if(hosted)assets.push('tree.z','tree.json','reflect.z','base.bin','detail.bin','fine-color.bin','fine-detail.bin','meadow.z','motion.z')
for(const file of assets)asset(file,fs.readFileSync(data+file))
const covers=hosted?/^(room|scene|square)-[a-z0-9]+\.jpg$/:/^room-[a-z0-9]+\.jpg$/
for(const file of fs.readdirSync('captures').filter(k=>covers.test(k)))moveCopy('captures/'+file,'views/'+file)
moveCopy('app/seal.svg','seal.svg')
moveCopy('app/style.css','style.css')
moveCopy('app/places.js','places.js')
let source=fs.readFileSync('app/index.html','utf8')
if(hosted){
 source=source.replace('<progress id="loadBar"></progress>','<progress id="loadBar" aria-label="载入场景"></progress><small id="transferSize" aria-hidden="true"></small><a id="switchProfile" href="?profile=phone">切换至轻量版</a>')
   .replace('<title>','<meta name="description" content="在浏览器里体验 Three.js 与 WebGPU 光线追踪，步行探索两层住宅、庭院与林荫街道。"><title>')
 fs.appendFileSync(path.join(dir,'style.css'),'\n#transferSize{color:#f7e3c1;font-variant-numeric:tabular-nums}#transferSize:empty{display:none}#switchProfile{color:inherit;pointer-events:auto;font-size:13px;text-underline-offset:4px;padding:5px 8px}#switchProfile:focus-visible{outline:2px solid #efbd7f;outline-offset:2px}\n')
}
put('index.html',source.replace(/<script type="importmap">.*?<\/script>/,hosted?'':'<script>window.CASA_PORTABLE=true</script>')
  .replaceAll('href="/','href="./').replaceAll('src="/','src="./'))
await build({
 entryPoints:['app/live.js','app/navigation.js','app/walkways.js'],bundle:true,outdir:dir,platform:'browser',format:'esm',minify:true,
 target:['safari17','chrome120'],legalComments:'inline',define:{
   'window.CASA_PORTABLE':String(!hosted),'window.CASA_HOSTED':String(hosted),
   'window.CASA_PARTS':hosted?JSON.stringify(parts):'{}'
 },
 plugins:[{name:'share-core',setup(api){api.onResolve({filter:/^\/three\/three\.core\.js$/},()=>({path:path.resolve('node_modules/three/build/three.core.js')}))}}]
})
moveCopy('node_modules/three/LICENSE','THREE-LICENSE.txt')
moveCopy('CREDITS.md','CREDITS.md')
const size=entry=>typeof entry==='number'?entry:entry.parts.reduce((sum,x)=>sum+x[1],0)
for(const phone of hosted?[false,true]:[true]){
 const transfer=Object.entries(parts).filter(([key])=>['mat.bin','env.bin','weave.z'].includes(key)||key.startsWith('p-')===phone)
 console.log(phone?'Phone':'Desktop',transfer.reduce((sum,[,entry])=>sum+size(entry),0),'scene bytes')
}
