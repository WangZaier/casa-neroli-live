// Build a local, tree-shaken WebGPU entry sharing the same Three.js core.
import {build} from 'esbuild'
await build({
 stdin:{contents:"export {WebGPURenderer} from 'three/webgpu'",resolveDir:process.cwd(),loader:'js'},
 outfile:'app/gpu-three.js',format:'esm',bundle:true,platform:'browser',target:'es2022',
 legalComments:'inline',minify:true,plugins:[{
   name:'shared-three-core',setup(b){b.onResolve({filter:/^\.\/three\.core\.js$/},()=>({path:'/three/three.core.js',external:true}))}
 }]
})