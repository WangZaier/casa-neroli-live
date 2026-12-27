// Build a self-contained static folder. No access to the local RTX server is
// needed, even when served by a host which sends no Content-Encoding on .z.
import path from 'node:path'
import fs from 'node:fs'
import {build} from 'esbuild'
import {fileURLToPath} from 'node:url'
const project=fileURLToPath(new URL('../',import.meta.url))
process.chdir(project)
const dir='mobile-site'
for(const rel of ['', 'scene','views'])fs.mkdirSync(path.join(dir,rel),{recursive:true})
const put=(rel,src)=>fs.writeFileSync(path.join(dir,rel),src)
const moveCopy=(from,to)=>fs.copyFileSync(from,path.join(dir,to))
const data=path.join(process.env.NEROLI_BUILD||'.','assets','chunks')+'/'
await import('./portable-detail.mjs')
const manifest=JSON.parse(fs.readFileSync(data+'p-fitted.json','utf8'))
let pack=1,bytes=0,total=0,blocks=[]
function flush(){
 if(!bytes)return
 put('scene/p-bundle'+pack+'.bin',Buffer.concat(blocks))
 total+=bytes;blocks=[];bytes=0;pack++
}
for(const d of manifest.mesh){
 const blob=fs.readFileSync(data+d.file+'.z')
 if(bytes&&bytes+blob.byteLength>5*1024*1024)flush()
 d.pack='p-bundle'+pack+'.bin';d.start=bytes;d.bytes=blob.byteLength
 bytes+=d.bytes;blocks.push(blob)
}
flush()
put('scene/p-index.json',JSON.stringify(manifest))
const assets=['mat.bin','env.bin','p-tree.z','p-tree.json','p-reflect.z','p-base.z','p-detail.z','p-meadow.z','weave.z']
for(const file of assets)moveCopy(data+file,'scene/'+file)
for(const file of fs.readdirSync('captures').filter(k=>/^room-[a-z0-9]+\.jpg$/.test(k)))moveCopy('captures/'+file,'views/'+file)
moveCopy('app/seal.svg','seal.svg')
moveCopy('app/style.css','style.css')
moveCopy('app/places.js','places.js')
const source=fs.readFileSync('app/index.html','utf8')
put('index.html',source.replace(/<script type="importmap">.*?<\/script>/,'<script>window.CASA_PORTABLE=true</script>')
  .replaceAll('href="/','href="./').replaceAll('src="/','src="./'))
await build({
 entryPoints:['app/live.js','app/navigation.js','app/walkways.js'],bundle:true,outdir:dir,platform:'browser',format:'esm',minify:true,
 target:['safari17','chrome120'],legalComments:'inline',define:{'window.CASA_PORTABLE':'true'},
 plugins:[{name:'share-core',setup(api){api.onResolve({filter:/^\/three\/three\.core\.js$/},()=>({path:path.resolve('node_modules/three/build/three.core.js')}))}}]
})
moveCopy('node_modules/three/LICENSE','THREE-LICENSE.txt')
moveCopy('CREDITS.md','CREDITS.md')
console.log('Static WebGPU/GL2,',manifest.mesh.reduce((n,x)=>n+x.i/3,0),'triangles,',total+assets.reduce((n,k)=>n+fs.statSync(data+k).size,0),'asset bytes')
