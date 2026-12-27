// Public HTTPS build only. Keep a single failed transfer from forcing the
// browser to redownload the full texture atlas. Local builds use readScene.
const received=new Set()
let bytes=0
async function transfer(file,length,signal){
 for(let tries=0;tries<3;tries++){
    if(signal?.aborted)throw signal.reason
    const controller=new AbortController()
    const abort=()=>controller.abort(signal.reason)
    signal?.addEventListener('abort',abort,{once:true})
    const timer=setTimeout(()=>controller.abort(),120000)
    try{
       const res=await fetch('./scene/'+file,{signal:controller.signal,cache:tries?'reload':'default'})
       if(!res.ok)throw Error('场景数据请求失败 '+file+' ('+res.status+')')
       const data=await res.arrayBuffer()
       if(data.byteLength!==length)throw Error('场景数据不完整 '+file)
       if(!received.has(file)){
         received.add(file)
         bytes+=length
         const meter=document.getElementById('transferSize')
         if(meter)meter.textContent='已读取 '+(bytes/1e6).toFixed(1)+' MB'
       }
       return data
    }catch(err){
       if(signal?.aborted||tries===2)throw err
    }finally{
       clearTimeout(timer)
       signal?.removeEventListener('abort',abort)
    }
    await new Promise(resolve=>setTimeout(resolve,400*(tries+1)))
 }
}
export async function hostedAsset(name,signal,inflate){
 const info=window.CASA_PARTS[name]
 if(!info)throw Error('找不到场景数据 '+name)
 if(typeof info==='number')return transfer(name,info,signal)
 const result=new Uint8Array(info.size)
 let next=0
 async function worker(){
   while(next<info.parts.length){
      const [file,length,offset,expected]=info.parts[next++]
      const raw=await transfer(file,length,signal)
      // .z inputs are already compressed streams. Only the raw PBR textures
      // are compressed separately per block.
      const data=info.gzip?await inflate(raw):raw
      if(data.byteLength!==expected)throw Error('场景分块不完整 '+file)
      result.set(new Uint8Array(data),offset)
   }
 }
 await Promise.all(Array.from({length:Math.min(info.parts.length,4)},worker))
 return result.buffer
}
