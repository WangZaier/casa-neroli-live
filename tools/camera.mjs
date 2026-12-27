// Render room thumbnails and the larger first-paint images from the same
// real, metre-space scene and the same native camera used in the live tour.
import fs from 'node:fs'
import path from 'node:path'
import {engine} from '../ray.mjs'
import {places,coverViews,squareViews,nearViews,closeZoom} from '../app/places.js'
import {preset,view,eyeEV} from '../app/view.js'
const build=path.resolve(process.env.NEROLI_BUILD||'.')
const captures=path.join(build,'captures')
fs.mkdirSync(captures,{recursive:true})
const opts=process.env.NCAM?JSON.parse(process.env.NCAM):{}
const jobs=[]
if(process.argv[2]==='--previews'){
  const requested=process.argv.slice(3)
  for(const key of requested.length?requested:Object.keys(places)){
    // Close-up thumbnails use actual GPU exports with the new field geometry.
    if(nearViews[key])continue
    jobs.push([key,416,234,96,'room-'])
    if(coverViews.includes(key))jobs.push([key,1920,1080,96,'scene-'])
    if(squareViews.includes(key))jobs.push([key,1536,1536,96,'square-'])
  }
}else{
  const w=Number(process.argv[2]||1152),h=Number(process.env.NCAM_HEIGHT||Math.round(w*9/16)),n=Number(process.argv[3]||16)
  for(const name of process.argv.slice(4))jobs.push([name,w,h,n,opts.prefix||''])
}
for(const [name,w,h,n,prefix] of jobs){
  if(!Object.hasOwn(places,name)||!/^[a-zA-Z0-9_-]*$/.test(prefix))throw Error('Unknown view or invalid prefix')
  if(![w,h,n].every(Number.isInteger)||Math.min(w,h,n)<1||w*h>8460000||Math.max(w,h)>3840)throw Error('Check output dimensions')
}
const e=engine(build)
let seq=0
try{
  await e.ready
  for(const [name,w,h,n,prefix] of jobs){
    const p=Object.assign(preset(name,w/h),opts.pose||{})
    const cfg={...view(p,w/h,opts.zoom||closeZoom[name]||1),width:w,height:h,exposure:(opts.ev??eyeEV(p))+(opts.bright??0),lamp:opts.lamp??1,sun:opts.sun??1}
    const start=performance.now();let frame
    for(let i=0;i<n;){
      const count=Math.min(n-i,4)
      frame=await e.frame({...cfg,id:++seq,count,base:i,mode:0})
      i+=count
    }
    console.log(prefix+name,w,h,Math.round(performance.now()-start),frame.length)
    fs.writeFileSync(path.join(captures,prefix+name+'.jpg'),frame.subarray(24))
  }
}finally{e.stop()}
