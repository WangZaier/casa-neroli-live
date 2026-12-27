import {hostedAsset} from './hosted.js'

// The workstation sends Content-Encoding. The portable version also runs on
// plain static hosts, so decode a gzip member only if it is still compressed.
export async function readScene(name,signal){
 const version=/^p-(?:meadow|fitted|index|bundle)/.test(name)?17:name==='weave.z'?19:name==='meadow.z'?14:10
 let data
 if(window.CASA_HOSTED){
    data=await hostedAsset(name,signal,inflate)
    if(name.endsWith('.json'))return JSON.parse(new TextDecoder().decode(data))
 }else{
    const response=await fetch('./scene/'+name+'?r='+version,{signal})
    if(!response.ok)throw Error('无法载入场景文件 '+name+' ('+response.status+')')
    if(name.endsWith('.json'))return response.json()
    data=await response.arrayBuffer()
 }
 if(name.endsWith('.z')&&data.byteLength>10){
    const id=new Uint8Array(data,0,3)
    if(id[0]===31&&id[1]===139&&id[2]===8)return inflate(data)
 }
 return data
}
const inflate=payload=>new Response(new Blob([payload]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()

// Mobile hosting batches neighbouring meshes in a handful of range-free files.
// Keep a pack only until all its independent mesh members have been consumed.
export function meshReader(manifest,signal){
 const open=new Map(),counts=new Map()
 for(const d of manifest.mesh)if(d.pack)counts.set(d.pack,(counts.get(d.pack)||0)+1)
 return async d=>{
    if(!d.pack)return readScene(d.file+'.z',signal)
    if(!open.has(d.pack))open.set(d.pack,readScene(d.pack,signal))
    const data=await open.get(d.pack)
    const left=counts.get(d.pack)-1
    counts.set(d.pack,left)
    if(!left)open.delete(d.pack)
    const raw=new Uint8Array(data,d.start,d.bytes)
    return inflate(raw)
 }
}
