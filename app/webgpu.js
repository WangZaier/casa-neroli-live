import {readScene,meshReader} from './scene-data.js'
import * as T from 'three'
import {WebGPURenderer} from './gpu-three.js'
import {surfaceShader,mipShader} from './daylight.js'
import {unpackField,instanceFormat} from './meadow.js'
import {meterWGSL,reflectionShader,toneShader,displayShader,lensShader} from './gloss.js'

// Use the device and swap chain of Three.WebGPURenderer for all passes.
// A shader/pipeline failure must be visible to the caller, never silently
// presented as a WebGPU session when Three switches to its WebGL backend.
export async function startWebGPU(canvas,phone,progress,fail){
 if(!isSecureContext||!navigator.gpu)throw Error('此页面无法使用 WebGPU，请检查 HTTPS 和浏览器支持')
 const adapter=await navigator.gpu.requestAdapter({powerPreference:phone?'low-power':'high-performance'})
 if(!adapter||adapter.info?.isFallbackAdapter)throw Error('浏览器未提供硬件 WebGPU 适配器')
 const device=await adapter.requestDevice({label:'Casa Neroli'})
 let stopped=false,activated=false,renderer
 const cancel=new AbortController()
 function dispose(){
   if(stopped)return
   stopped=true;cancel.abort()
   if(renderer?.backend?.isWebGPUBackend)renderer.dispose()
   device.destroy()
 }
 function report(reason){
   if(stopped||!activated)return
   dispose();fail(Error(reason?.message||String(reason)))
 }
 device.addEventListener('uncapturederror',evt=>report(evt.error))
 device.lost.then(info=>{if(info.reason!=='destroyed')report(new Error(info.message||'WebGPU 设备已重置'))})
 try{
   const format=navigator.gpu.getPreferredCanvasFormat()
   const control={device,format,phone,progress,report,signal:cancel.signal}
   progress(.025,'准备 WebGPU 光照与材质')
   const pipeline=await buildPipelines(control)
   device.pushErrorScope('out-of-memory');device.pushErrorScope('validation')
   const state=await initialize(control,pipeline)
   const validation=await device.popErrorScope(),oom=await device.popErrorScope()
   if(validation||oom)throw Error((validation||oom).message)
   renderer=new WebGPURenderer({device,canvas,depth:false,stencil:false,alpha:false,antialias:false})
   renderer.onDeviceLost=info=>{if(info.reason!=='destroyed')report(new Error(info.message))}
   await renderer.init()
   const context=renderer.getContext()
   if(!renderer.backend.isWebGPUBackend||renderer.backend.device!==device||!context?.getCurrentTexture){
     throw Error('Three.js 未能启动 WebGPU 后端')
   }
   activated=true
   return {renderer,context,dispose,adapterName:adapter.info?.description||adapter.info?.vendor||'',...state}
 }catch(e){dispose();throw e}
}

async function buildPipelines({device:g,format}){
 const make=async(label,code)=>{
    const m=g.createShaderModule({label,code})
    if(m.getCompilationInfo){
      const issues=(await m.getCompilationInfo()).messages.filter(x=>x.type==='error')
      if(issues.length)throw Error(label+' '+issues.map(x=>x.lineNum+':'+x.linePos+' '+x.message).join(' / '))
    }
    return m
 }
 const [surface,trace,tone,output,mip,lens,meter]=await Promise.all([
   make('Daylight',surfaceShader),make('Specular & contact',reflectionShader),
   make('Film',toneShader),make('Presentation',displayShader),make('Mip filters',mipShader),make('Lens',lensShader),make('Exposure',meterWGSL)
 ])
 const desc=[
   {arrayStride:24,attributes:[
     {shaderLocation:0,offset:0,format:'sint16x4'},
     {shaderLocation:1,offset:8,format:'unorm8x4'},
     {shaderLocation:2,offset:12,format:'float16x2'},
     {shaderLocation:3,offset:16,format:'unorm8x4'},
     {shaderLocation:4,offset:20,format:'unorm8x4'}
   ]}
 ]
 const frameFormat='rgba16float',colors=Array(4).fill(frameFormat)
 const targets=colors.map(format=>({format}))
 const alphaTargets=[{format:frameFormat,blend:{
     color:{srcFactor:'src-alpha',dstFactor:'one-minus-src-alpha'},
     alpha:{srcFactor:'one',dstFactor:'one-minus-src-alpha'}
   }},{format:frameFormat},{format:frameFormat},{format:frameFormat}]
 function raster(module,vs,fs,targets,depth,buffers=[]){
   const depthStencil=depth?{format:'depth32float',depthWriteEnabled:depth===1,depthCompare:depth===3?'always':'less-equal'}:undefined
   return g.createRenderPipelineAsync({label:fs,layout:'auto',vertex:{module,entryPoint:vs,buffers},
     primitive:{topology:'triangle-list',cullMode:'none'},fragment:{module,entryPoint:fs,targets},depthStencil})
 }
 function kernel(module,entryPoint,constants){
    return g.createComputePipelineAsync({label:entryPoint,layout:'auto',compute:{module,entryPoint,constants}})
 }
 const filterTarget=[{format:'rgba8unorm',blend:{
   color:{srcFactor:'zero',dstFactor:'src'},alpha:{srcFactor:'zero',dstFactor:'one'}
 }}]
 const [sun,opaque,clear,sky,lighting,grade,present,mipsRGB,mipsLinear,energy,blurX,blurY,
    meterLight,field,fieldSun,rigid,leaves,fieldLeaves]=await Promise.all([
   raster(surface,'sunVertex','sunDepth',[],1,desc),
   raster(surface,'solidVertex','shade',targets,1,desc),
   raster(surface,'solidVertex','shade',alphaTargets,2,desc),
   raster(surface,'fullscreen','horizon',targets,3),
   kernel(trace,'illuminate'),raster(tone,'fullscreen','combine',[{format:frameFormat}],0),
   raster(output,'fullscreen','display',[{format}],0),
   kernel(mip,'down',{gamma:1}),kernel(mip,'down',{gamma:0}),
   ...['lampEnergy','blurX','blurY'].map(name=>raster(lens,'fullscreen',name,[{format:frameFormat}],0)),
   kernel(meter,'meter'),
   raster(surface,'fieldVertex','shade',targets,1,instanceFormat),
   raster(surface,'fieldSun','sunDepth',[],1,instanceFormat),
   raster(surface,'sunVertex','sunSolid',[],1,desc),
   raster(surface,'sunVertex','sunFilter',filterTarget,2,desc),
   raster(surface,'fieldSun','sunFilter',filterTarget,2,instanceFormat)
 ])
 return {sun,opaque,clear,sky,lighting,grade,present,mipsRGB,mipsLinear,energy,blurX,blurY,colors,meterLight,field,fieldSun,rigid,leaves,fieldLeaves}
}

function newBuffer(g,input,usage,label){
 const bytes=new Uint8Array(input.buffer??input,input.byteOffset||0,input.byteLength)
 if(!bytes.length||bytes.length>g.limits.maxBufferSize)throw Error('模型容量超出设备限制')
 const b=g.createBuffer({label,size:(bytes.byteLength+3)&~3,usage,mappedAtCreation:true})
 new Uint8Array(b.getMappedRange()).set(bytes);b.unmap();return b
}
function group(device,pipeline,items){
 return device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:Object.entries(items).map(([i,e])=>({binding:Number(i),resource:e instanceof GPUBuffer?{buffer:e}:e}))})
}
function mipArray(g,pipes,bytes,width,count,gamma){
 const levels=1+Math.round(Math.log2(width)),format=gamma?'rgba8unorm-srgb':'rgba8unorm'
 if(bytes&&bytes.byteLength!==width*width*4*count)throw Error('材质贴图长度有误')
 const tex=g.createTexture({label:gamma?'PBR color':'PBR normals',size:[width,width,count],format:'rgba8unorm',
    usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.COPY_DST,
    mipLevelCount:levels,viewFormats:gamma?[format]:[]})
 const read={format,dimension:'2d-array',usage:GPUTextureUsage.TEXTURE_BINDING}
 if(!bytes)return tex.createView(read)
 const stride=width*width*4
 for(let i=0;i<count;i+=8){
    const n=Math.min(8,count-i)
    g.queue.writeTexture({texture:tex,origin:[0,0,i]},new Uint8Array(bytes,i*stride,stride*n),
      {bytesPerRow:width*4,rowsPerImage:width},[width,width,n])
 }
 const pipeline=gamma?pipes.mipsRGB:pipes.mipsLinear
 const cmd=g.createCommandEncoder({label:'Mipmap construction'})
 for(let i=1;i<levels;i++){
    const input=tex.createView({...read,baseMipLevel:i-1,mipLevelCount:1})
    const output=tex.createView({dimension:'2d-array',baseMipLevel:i,mipLevelCount:1,usage:GPUTextureUsage.STORAGE_BINDING})
    const pass=cmd.beginComputePass()
    pass.setPipeline(pipeline)
    pass.setBindGroup(0,group(g,pipeline,[input,output]))
    const n=Math.ceil((width>>i)/8)
    pass.dispatchWorkgroups(n,n,count);pass.end()
 }
 g.queue.submit([cmd.finish()])
 return tex.createView(read)
}

// Walking and stationary detail use the same metric positions, UVs, normals
// and baked light. Only the triangle index stream varies. Keep exactly one
// vertex buffer per chunk even when the user switches repeatedly between the two.
function indexedDraw(g,b,n,ids,label){
 if(!ids.length){
    const ix=newBuffer(g,new Uint32Array(1),GPUBufferUsage.INDEX,label)
    return {b,ix,format:'uint32',count:0}
 }
 const small=n<=65536
 const ix=newBuffer(g,small?new Uint16Array(ids):ids,GPUBufferUsage.INDEX,label)
 return {b,ix,format:small?'uint16':'uint32',count:ids.length}
}
// A centimetre-scale simplification can join the front and back of fine
// fabric. Remove exactly those material faces, in both LODs, before uploading
// their independently lit plies. No second draw on top of welded triangles.
function fittedWeave(bytes,mesh) {
 const h=new DataView(bytes).getUint32(0,true)
 const {replace,mesh:cloth}=JSON.parse(new TextDecoder().decode(new Uint8Array(bytes,4,h)))
 for(const d of mesh)if(!d.clear)d.skip=replace[d.g]
 for(const d of cloth){
   d.fitted=bytes.slice(4+h+d.start,4+h+d.start+d.n*24+d.i*4)
   mesh.push(d)
 }
}
function unpick(a,d,ids){
 if(!d.skip)return ids
 let out=0
 const settings=d.g==='10-F'
 for(let i=0;i<ids.length;i+=3){
    const k=a[2*ids[i]+1]>>>16
    if(d.skip.includes(k))continue
    // Metals are shared between taps, cabinet hardware and the place settings.
    // Only the original four forks and four knives were refitted.
    if(settings&&(k===28||k===117)){
      const j=2*ids[i],z=d.center[2]+(a[j+1]<<16>>16)*d.scale
      if(z>1.25&&z<1.282){
        const x=d.center[0]+(a[j]<<16>>16)*d.scale,y=d.center[1]+(a[j]>>16)*d.scale
        if(x>3.44&&x<4.29&&y>5.21&&y<6.57)continue
      }
    }
    ids[out++]=ids[i];ids[out++]=ids[i+1];ids[out++]=ids[i+2]
 }
 return ids.subarray(0,out)
}
function uploadMesh(g,raw,d){
 const n=d.n,att=new Uint32Array(raw)
 if(d.g==='10-F'||d.g==='weave-10-F'){
    // Keep the trailing ply and rolled hems in front of the oven door.
    const p=new Int16Array(raw,0,n*4),[cx,cy,cz]=d.center,s=d.scale
    for(let j=0;j<p.length;j+=4){
      if(p[j+3]!==39&&p[j+3]!==42&&p[j+3]!==130)continue
      const y=cy+p[j+1]*s
      if(y<=7.454||y>7.552)continue
      const x=cx+p[j]*s,z=cz+p[j+2]*s
      if(x>4.37&&x<4.7&&z>.70&&z<1.16)
        p[j+1]=Math.round((7.454+.034*Math.tanh((y-7.454)/.034)-cy)/s)
    }
 }
 const b=g.createBuffer({label:d.g,size:24*n,usage:GPUBufferUsage.VERTEX,mappedAtCreation:true})
 const dst=new Uint32Array(b.getMappedRange())
 for(let i=0;i<n;i++){
   const at=i*6
   dst[at]=att[2*i];dst[at+1]=att[2*i+1]
   dst[at+2]=att[2*n+i];dst[at+3]=att[3*n+i]
   dst[at+4]=att[4*n+2*i];dst[at+5]=att[4*n+2*i+1]
 }
 b.unmap()
 if(d.small)d.small=unpick(att,d,d.small)
  return indexedDraw(g,b,n,unpick(att,d,att.subarray(n*6)),'Surface triangles')
}
function drawMesh(encoder,obj,slot){
 encoder.setVertexBuffer(0,obj.b);encoder.setIndexBuffer(obj.ix,obj.format)
 encoder.drawIndexed(obj.count,1,0,0,slot)
}
async function initialize({device:g,format,phone,progress,signal,report},pipes){
 const prefix=phone?'p-':''
 const request=path=>readScene(path,signal)
 const index=phone&&!window.CASA_PORTABLE&&!window.CASA_HOSTED?'p-fitted.json':prefix+'index.json'
 const [manifest,meta,table,sky,detailData]=await Promise.all([index,prefix+'tree.json','mat.bin','env.bin',prefix+'meadow.z'].map(request))
 const readMesh=meshReader(manifest,signal)
 const mesh=manifest.mesh,mt=new Float32Array(table)
 let hd=0
 for(let k=0;k<manifest.materials;k++)mt[k*16+13]=!phone&&mt[k*16+14]===1024?hd++:-1
 const meadow=unpackField(detailData,mt)
 const mBuffer=newBuffer(g,meadow.table,GPUBufferUsage.STORAGE,'PBR coefficients')
 const lampBuffer=newBuffer(g,meadow.lights,GPUBufferUsage.STORAGE,'Local sources')
 const sensor=newBuffer(g,new Float32Array([0,5,0,0]),GPUBufferUsage.STORAGE,'Lens state')
 const perFrame=new Float32Array(84),fields=new Uint32Array(perFrame.buffer)
 const frame=g.createBuffer({size:perFrame.byteLength,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.UNIFORM})
 const baseCount=mesh.length
 fittedWeave(await request('weave.z'),mesh)
 const offsets=mesh.flatMap(d=>[...d.center,d.scale])
 const transforms=newBuffer(g,new Float32Array(offsets),GPUBufferUsage.STORAGE,'Mesh bounds')
 const sampler={addressModeU:'repeat',addressModeV:'repeat',minFilter:'linear',magFilter:'linear',mipmapFilter:'linear'}
 const tiled=g.createSampler({...sampler,maxAnisotropy:phone?1:8})
 const linear=g.createSampler(sampler),filter=g.createSampler({magFilter:'linear',minFilter:'linear'})
 const env=g.createTexture({label:'Sky',size:[1024,512],format:'rgba16float',usage:GPUTextureUsage.COPY_DST|GPUTextureUsage.TEXTURE_BINDING})
 g.queue.writeTexture({texture:env},sky,{bytesPerRow:8192},[1024,512])
 const skyMap=env.createView()
 progress(.08,'载入材质和自然光')
 const tex=async(file,size,c,color)=>mipArray(g,pipes,file?await request(file):null,size,c,color)
 const diffuse=await tex(phone?'p-base.z':'base.bin',phone?256:512,manifest.layers,true)
 const normals=await tex(phone?'p-detail.z':'detail.bin',phone?128:256,manifest.layers,false)
 const fine=await tex(phone?null:'fine-color.bin',phone?1:1024,phone?1:hd,true)
 const micro=await tex(phone?null:'fine-detail.bin',phone?1:512,phone?1:hd,false)
 const textureErrors=await g.popErrorScope()
 if(textureErrors)throw Error('材质上传 '+textureErrors.message)
 g.pushErrorScope('validation')
 progress(.23,'准备光线与反射')
 const tree=await request(prefix+'tree.z')
 const bounds=newBuffer(g,tree,GPUBufferUsage.STORAGE,'World BVH')
 const facets=await request(prefix+'reflect.z')
 const step=Math.ceil(facets.byteLength/32)*16
 if(step>g.limits.maxStorageBufferBindingSize||tree.byteLength>g.limits.maxStorageBufferBindingSize)throw Error('设备反射缓冲上限不足')
 const triangleA=newBuffer(g,new Uint8Array(facets,0,step),GPUBufferUsage.STORAGE,'Ray triangles A')
 const triangleB=newBuffer(g,new Uint8Array(facets,step),GPUBufferUsage.STORAGE,'Ray triangles B')
 fields[64]=meta.nodes;fields[65]=step/16;fields[67]=hd
 const sun=new T.Vector3(...manifest.sun.axis).normalize()
 // Align the sun map with the street to cover both pavements without
 // surrendering texels to the corners of a rotated neighbourhood.
 const light=new T.OrthographicCamera(-22,22,22,-22,.2,92)
 const at=new T.Vector3(0,-2.4,2.35)
 light.up.set(0,1,0);light.position.copy(at).addScaledVector(sun,43);light.lookAt(at);light.updateMatrixWorld()
 const lightVP=new T.Matrix4().multiplyMatrices(light.projectionMatrix,light.matrixWorldInverse)
 lightVP.toArray(perFrame,16);sun.toArray(perFrame,48)
 perFrame.set(manifest.sun.radiance,68)
 const size=Math.min(phone?2560:6144,g.limits.maxTextureDimension2D)
 const shadow=g.createTexture({size:[size,size],format:'depth32float',usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING})
 const shadowView=shadow.createView()
 const mapSize=phone?1280:3072
 const solarMap=format=>g.createTexture({size:[mapSize,mapSize],format,usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.RENDER_ATTACHMENT}).createView()
 const solidMap=solarMap('depth32float'),opticalMap=solarMap('rgba8unorm')
 const pcf=g.createSampler({compare:'less-equal',minFilter:'linear',magFilter:'linear'})
 const input=[frame,mBuffer,diffuse,tiled,skyMap,linear]
 const attach=[...input,transforms,normals,fine,micro,shadowView,pcf,solidMap,opticalMap,lampBuffer,sensor]
 const daylight=group(g,pipes.opaque,attach),glass=group(g,pipes.clear,attach)
 const origSun={0:frame,1:mBuffer,2:diffuse,5:linear,6:transforms}
 const sunBind=group(g,pipes.sun,origSun)
 const solidBind=group(g,pipes.rigid,origSun),leafBind=group(g,pipes.leaves,origSun)
 const fieldSunItems={0:frame,1:mBuffer,2:diffuse,5:linear}
 const fieldSunBind=group(g,pipes.fieldSun,fieldSunItems)
 const fieldLeafBind=group(g,pipes.fieldLeaves,fieldSunItems)
 const fieldItems={...attach};delete fieldItems[6]
 const fieldBind=group(g,pipes.field,fieldItems)
 const horizon=group(g,pipes.sky,{0:frame,4:skyMap,5:linear,15:sensor})
 const rendererMesh=new T.Scene()
 function record(d,model){
   const b=g.createRenderBundleEncoder({colorFormats:pipes.colors,depthStencilFormat:'depth32float'})
   b.setPipeline(d.clear?pipes.clear:pipes.opaque)
   b.setBindGroup(0,d.clear?glass:daylight)
   drawMesh(b,model,d.slot)
   return b.finish()
 }
 if(!phone){
   const buffer=await request('motion.z'),counts=new Uint32Array(buffer,0,baseCount)
   let offset=counts.byteLength
   for(let k=0;k<baseCount;k++){
     const d=mesh[k]
     if(counts[k]&&counts[k]<d.i&&!d.clear&&!/^(out-41|out-44|lamps|shell35|shell15|street-furniture|street-light)/.test(d.g))d.small=new Uint32Array(buffer,offset,counts[k])
     offset+=counts[k]*4
   }
   if(offset!==buffer.byteLength)throw Error('移动模型数据有误')
 }
 const layoutError=await g.popErrorScope()
 if(layoutError)throw Error('资源绑定 '+layoutError.message)
 g.pushErrorScope('validation')
 let next=0,ready=0,delivered=performance.now()
 const releaseThread=()=>globalThis.scheduler?.yield?.()??new Promise(resolve=>setTimeout(resolve,0))
 const queue=async()=>{
   while(next<mesh.length){
      const i=next++,d=mesh[i];d.slot=i
      const raw=d.fitted||await readMesh(d)
      delete d.fitted
      if(raw.byteLength!==d.n*24+d.i*4)throw Error('三维分块缺少数据')
      const o=new T.Object3D();o.name=d.g;o.matrixAutoUpdate=false
      const info=o.userData
      info.raw=uploadMesh(g,raw,d)
      info.fine=record(d,info.raw)
      if(d.small){
        info.motion=record(d,indexedDraw(g,info.raw.b,d.n,d.small,'Walking triangles'))
        d.small=null
      }
      info.slot=i;info.clear=d.clear
      info.bounds=new T.Box3(new T.Vector3(...d.min),new T.Vector3(...d.max))
      info.center=info.bounds.getCenter(new T.Vector3())
      // Small fittings need their silhouette before the doorway fills the view.
      info.radius=/^(10-F|10-E|20-E|out-45)/.test(d.g)?8.4:d.g.startsWith('out-4')?4.2:
                  d.g.startsWith('shell')?5.6:d.g==='street-canopy'?9.6:d.g.startsWith('street')?5.7:5.6
      rendererMesh.add(o)
      if(performance.now()-delivered>33){delivered=performance.now();await releaseThread()}
      progress(.32+.61*(++ready)/mesh.length,phone?'载入移动版场景':'载入全屋与庭院')
   }
 }
 await Promise.all(Array.from({length:phone?3:6},queue))
 progress(.95,'计算窗影与树影')
 // Three light-space passes at loading time, shared by every camera view.
 // The high-resolution first hit gives the penumbra. The lower-resolution
 // solid depth stops light at real walls. The final map multiplies wavelength
 // dependent transmission through the individual overlapping leaves.
 g.queue.writeBuffer(frame,0,perFrame)
 const templates=meadow.templates.map(({v,i,ni})=>({
    v:newBuffer(g,v,GPUBufferUsage.VERTEX,'Botanic detail'),
    i:newBuffer(g,i,GPUBufferUsage.INDEX,'Botanic faces'),ni
 }))
 const instances=newBuffer(g,meadow.instances,GPUBufferUsage.VERTEX,'Street and garden')
 // All 105 blades in a turf patch retain their roots, tips and individual
 // colours in the mid distance. Only the intermediate bends are removed.
 const midBlade=new Map()
 for(const b of meadow.groups){
   if(b.type!=='sward'||midBlade.has(b.mesh))continue
   const n=meadow.templates[b.mesh].v.byteLength/36
   if(n%9!==0)throw Error('草叶模型与简化索引不匹配')
   const index=[]
   for(let i=0;i<n;i+=9)index.push(i,i+4,i+1,i+1,i+4,i+5,i+4,i+5,i+8)
   midBlade.set(b.mesh,{v:templates[b.mesh].v,i:newBuffer(g,new Uint32Array(index),GPUBufferUsage.INDEX,'Turf silhouettes'),ni:index.length})
 }
 const drawField=(encoder,b,template=templates[b.mesh])=>{
   encoder.setVertexBuffer(0,template.v);encoder.setVertexBuffer(1,instances)
   encoder.setIndexBuffer(template.i,'uint32')
   encoder.drawIndexed(template.ni,b.count,0,0,b.first)
 }
 const depthPass=view=>({view,depthClearValue:1,depthLoadOp:'clear',depthStoreOp:'store'})
 const enc=g.createCommandEncoder({label:'Noon sun and foliage'})
 const project=(target,pipe,set)=>{
   const pass=enc.beginRenderPass({colorAttachments:[],depthStencilAttachment:depthPass(target)})
   pass.setPipeline(pipe);pass.setBindGroup(0,set)
   for(const o of rendererMesh.children){
     const d=o.userData
     if(d.clear||pipe===pipes.rigid&&o.name.startsWith('out-42'))continue
     drawMesh(pass,d.raw,d.slot)
   }
   if(pipe===pipes.sun){
     pass.setPipeline(pipes.fieldSun);pass.setBindGroup(0,fieldSunBind)
     // Sub-centimetre grass derives occlusion from blade height rather than
     // an atlas whose texel footprint is wider than a blade.
     for(const b of meadow.groups)if(b.type!=='sward')drawField(pass,b)
   }
   pass.end()
 }
 project(shadowView,pipes.sun,sunBind)
 project(solidMap,pipes.rigid,solidBind)
 const transmission=enc.beginRenderPass({
   colorAttachments:[{view:opticalMap,clearValue:[1,1,1,1],loadOp:'clear',storeOp:'store'}],
   depthStencilAttachment:{view:solidMap,depthLoadOp:'load',depthStoreOp:'store'}
 })
 transmission.setPipeline(pipes.leaves);transmission.setBindGroup(0,leafBind)
 for(const o of rendererMesh.children){
    const d=o.userData
    if(!d.clear&&!/^(shell|street-ground|lamps)/.test(o.name))drawMesh(transmission,d.raw,d.slot)
    delete d.raw
 }
 transmission.setPipeline(pipes.fieldLeaves);transmission.setBindGroup(0,fieldLeafBind)
 for(const b of meadow.groups)if(/^(shoots|daisy|grass|clover)/.test(b.type))drawField(transmission,b)
 transmission.end();g.queue.submit([enc.finish()])
 // Opaque extras are grouped spatially. Reuse each bundle and its buffers
 // for the whole lifetime of the viewer, including changes in resolution.
 for(const b of meadow.groups){
   const bundle=g.createRenderBundleEncoder({colorFormats:pipes.colors,depthStencilFormat:'depth32float'})
   bundle.setPipeline(pipes.field);bundle.setBindGroup(0,fieldBind);drawField(bundle,b)
   const o=new T.Object3D(),d=o.userData
   o.name='detail-'+b.type;o.matrixAutoUpdate=false
   d.slot=rendererMesh.children.length;d.clear=false;d.fine=bundle.finish()
   d.bounds=new T.Box3(new T.Vector3(...b.min),new T.Vector3(...b.max))
   d.center=d.bounds.getCenter(new T.Vector3())
   d.far=b.range;d.radius=b.range
   if(b.type==='sward'){
     const mid=g.createRenderBundleEncoder({colorFormats:pipes.colors,depthStencilFormat:'depth32float'})
     mid.setPipeline(pipes.field);mid.setBindGroup(0,fieldBind)
     drawField(mid,b,midBlade.get(b.mesh))
     d.mid=mid.finish();d.far=6.53
   }
   rendererMesh.add(o)
 }
 await g.queue.onSubmittedWorkDone()
 return makeFramePass({g,pipes,rendererMesh,horizon,frame,perFrame,fields,input,bounds,triangleA,triangleB,filter,phone,report,signal,sensor})
}

function makeFramePass({g,pipes,rendererMesh,horizon,frame,perFrame,fields,input,bounds,triangleA,triangleB,filter,phone,report,signal,sensor}){
 const viewProj=new T.Matrix4(),frustum=new T.Frustum()
 const dimensions=new T.Vector2()
 const opaque=[],translucent=[]
 let current=null,completed=0,count=0,w=0,h=0,currentlyMoving=false
 let textures=[],levelTargets=new Map(),depth,beauty,normal,roughness,composited,showBindings,smallA,smallB,lensBind
 let inFlight=0,lastStage=-1,indirect,meterBinding
 let lastTime=0,windClock=0,lastCut=-1
 function allocate(w,h,format='rgba16float',compute=false){
   const usage=(compute?GPUTextureUsage.STORAGE_BINDING:GPUTextureUsage.RENDER_ATTACHMENT)|GPUTextureUsage.TEXTURE_BINDING
   const t=g.createTexture({size:[w,h],format,usage})
   textures.push(t);return t.createView()
 }
 function screen(width,height){
   for(const t of textures)t.destroy()
   textures=[];levelTargets.clear();w=width;h=height;lastStage=-1;count=0;current=null
   depth=allocate(w,h,'depth32float')
   beauty=allocate(w,h);normal=allocate(w,h);roughness=allocate(w,h);indirect=allocate(w,h)
    meterBinding=group(g,pipes.meterLight,[frame,beauty,normal,sensor])
   composited=[allocate(w,h),allocate(w,h)]
   const downX=Math.ceil(w/4),downY=Math.ceil(h/4)
   smallA=allocate(downX,downY);smallB=allocate(downX,downY)
   lensBind=[group(g,pipes.energy,[beauty]),group(g,pipes.blurX,[smallA,filter]),group(g,pipes.blurY,[smallB,filter])]
   showBindings=composited.map(v=>group(g,pipes.present,[frame,v,filter]))
 }
 function rays(tier,limit){
    const s=Math.min(1,limit/Math.max(w,h))
    const x=Math.max(1,Math.round(w*s)),y=Math.max(1,Math.round(h*s))
    const key=x+'-'+y
    if(!levelTargets.has(key)){
      const views=[allocate(x,y,'rgba16float',true),allocate(x,y,'rgba16float',true)]
      const lighting=views.map((v,i)=>group(g,pipes.lighting,{0:frame,1:input[1],2:input[2],4:input[4],5:input[5],6:bounds,7:triangleA,8:triangleB,9:normal,10:roughness,11:views[1-i],12:v,13:indirect,14:beauty,15:sensor}))
      const grade=views.map((v,i)=>group(g,pipes.grade,{0:frame,1:beauty,2:normal,3:roughness,4:v,5:composited[1-i],6:filter,7:smallA,15:sensor}))
      levelTargets.set(key,{x,y,lighting,grade})
    }
    return levelTargets.get(key)
 }
 const attachment=view=>({view,loadOp:'clear',storeOp:'store',clearValue:[0,0,0,0]})
 function present(encoder,ctx){
    const pass=encoder.beginRenderPass({label:'Screen',colorAttachments:[attachment(ctx.getCurrentTexture().createView())]})
    pass.setPipeline(pipes.present);pass.setBindGroup(0,showBindings[completed]);pass.draw(3);pass.end()
 }
 function submit(cmd){
    g.queue.submit([cmd.finish()])
    const failed=g.popErrorScope()
    failed.then(err=>{if(err&&!signal.aborted)report(err)})
    inFlight++
    const done=()=>{inFlight--}
    g.queue.onSubmittedWorkDone().then(done,done)
 }
 function recordBase(encoder,camera,v,motion,lower,quality){
   frustum.setFromProjectionMatrix(viewProj)
   const [x,y,z]=v.eye
   const inside=x> -6.2&&x<7&&y>.33&&y<8.08,occluded=x>2||x< -1.83||y<3.61
   opaque.length=translucent.length=0
   for(const o of rendererMesh.children){
     const d=o.userData
     if(inside&&occluded&&((z<3.23&&o.name.startsWith('20-'))||(z>4.22&&z<6.96&&o.name.startsWith('10-'))))continue
     if(!frustum.intersectsBox(d.bounds))continue
     const dist=d.bounds.distanceToPoint(camera.position)
     if(d.far&&dist>d.far*(phone?.81:1.))continue
     const lod=d.radius*[.71,1,1.31][quality]*(lower?.78:1.)
     d.bundle=motion&&d.motion&&dist>lod?d.motion:d.fine
     if(d.mid&&dist>(phone?1.1:motion?1.44:1.87))d.bundle=d.mid
     d.sort=d.clear?camera.position.distanceToSquared(d.center):dist
     if(d.clear)translucent.push(d);else opaque.push(d)
   }
   opaque.sort((a,b)=>a.sort-b.sort||a.slot-b.slot)
   translucent.sort((a,b)=>b.sort-a.sort||a.slot-b.slot)
   const pass=encoder.beginRenderPass({label:'Primary visibility and materials',
     colorAttachments:[attachment(beauty),attachment(normal),attachment(roughness),attachment(indirect)],
     depthStencilAttachment:{view:depth,depthLoadOp:'clear',depthClearValue:1,depthStoreOp:'discard'}})
   pass.setPipeline(pipes.sky);pass.setBindGroup(0,horizon);pass.draw(3)
   pass.executeBundles(opaque.concat(translucent).map(d=>d.bundle))
   pass.end()
   for(let i=0;i<3;i++){
      const glow=encoder.beginRenderPass({label:"Lamp bloom",colorAttachments:[attachment(i===1?smallB:smallA)]})
      glow.setPipeline([pipes.energy,pipes.blurX,pipes.blurY][i]);glow.setBindGroup(0,lensBind[i]);glow.draw(3);glow.end()
   }
 }
 return {
    canDraw(){return !signal.aborted&&inFlight<2},
    show(){
      if(!current||signal.aborted)return
      g.pushErrorScope('validation')
      const enc=g.createCommandEncoder()
      present(enc,this.context);submit(enc)
    },
    render(camera,v,motion,quality,dirty,lower){
      const sz=this.renderer.getDrawingBufferSize(dimensions)
      g.pushErrorScope('validation')
      if(sz.x!==w||sz.y!==h)screen(sz.x,sz.y)
      if(currentlyMoving!==motion||dirty||motion){count=0;lastStage=-1}
      currentlyMoving=motion
      const cap=phone?(motion?[384,480,612]:[690,850,1152]):motion?(lower?[672,880,1200]:[790,1200,1584]):[1392,2112,2880]
      const out=rays(quality,cap[quality])
      const views=phone?[3,6,10][quality]:v.subject&&v.dof?[5,20,48][quality]:[5,10,16][quality]
      const maxSamples=(phone?[6,12,20]:[5,20,48])[quality]
      const layer=Math.floor(count*views/maxSamples)
      const i=count&1
      const jitterX=motion?0:(layer+.5)/views-.5
      const coeff=views===48?19:views===20?9:views===16?7:views===6?5:views===3?2:3
      const jitterY=motion?0:((layer*coeff)%views+.5)/views-.5
      if(!motion)camera.setViewOffset(w,h,jitterX,jitterY,w,h)
      viewProj.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse)
      if(!motion)camera.clearViewOffset()
      const {eye,forward,right,up}=v
      viewProj.toArray(perFrame,0);perFrame.set(eye,32);perFrame.set(right,36);perFrame.set(up,40)
      for(let k=0;k<3;k++)perFrame[44+k]=forward[k]+right[k]*(jitterX*2/w)-up[k]*(jitterY*2/h)
      perFrame.set([w,h,out.x,out.y,2**v.exposure,v.lamp,count,motion?-1:layer,+motion,+lower,+phone,Math.hypot(...right)*2],52)
      fields[66]=phone?(motion?148:310):motion?(lower?230:356):[420,610,896][quality]
      const now=performance.now(),dt=Math.min(.12,(now-lastTime)*.001)
      lastTime=now
      // Hold the scene time still while sampling so a stationary crown
      // resolves to individual leaves. New navigation wakes the breeze.
      if(motion&&v.breeze)windClock+=dt
      perFrame.set([dt, v.dof?1:0, windClock,+v.breeze, v.manualEV, +(v.cut!==lastCut),v.subject||0,0],72)
      lastCut=v.cut
      const a=layer*2.39996323
      const r=!motion&&layer>0&&quality>0&&!phone?Math.sqrt((layer-.5)/(views-1)):0
      perFrame[80]=r*Math.cos(a)/Math.hypot(...right)
      perFrame[81]=r*Math.sin(a)/Math.hypot(...up)
      g.queue.writeBuffer(frame,0,perFrame)
      const cmd=g.createCommandEncoder({label:'Casa Neroli'})
      if(lastStage!==layer||motion)recordBase(cmd,camera,v,motion,lower,quality)
      lastStage=layer
      const pass=cmd.beginComputePass({label:'Reflection, contact, refraction and local bounce'})
      pass.setPipeline(pipes.lighting);pass.setBindGroup(0,out.lighting[i]);pass.dispatchWorkgroups(Math.ceil(out.x/8),Math.ceil(out.y/8));pass.end()
      const meter=cmd.beginComputePass({label:'Photometry and focus'})
      meter.setPipeline(pipes.meterLight);meter.setBindGroup(0,meterBinding)
      meter.dispatchWorkgroups(1);meter.end()
      const film=cmd.beginRenderPass({label:'Resolve',colorAttachments:[attachment(composited[i])]})
      film.setPipeline(pipes.grade);film.setBindGroup(0,out.grade[i]);film.draw(3);film.end()
      completed=i;current=out
      present(cmd,this.context);submit(cmd)
      if(motion)return 0
      return ++count
    }
 }
}
