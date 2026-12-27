import * as THREE from 'three'
import {view,preset,eyeEV,clamp} from './view.js'
import {places,nearViews,closeZoom} from './places.js'

const $=id=>document.getElementById(id)
const el=$('view'), main=$('viewer')
const reduce=matchMedia('(prefers-reduced-motion:reduce)')
const query=new URLSearchParams(location.search)
const wCanvas=$('wview')
const phone=!!window.CASA_PORTABLE||query.get('profile')==='phone'||(query.get('profile')!=='desktop'&&(matchMedia('(any-pointer:coarse)').matches&&Math.min(screen.width,screen.height)<1120||navigator.userAgentData?.mobile===true))
main.classList.toggle('portable',phone)
const allowNative=!window.CASA_HOSTED&&!window.CASA_PORTABLE&&['127.0.0.1','localhost'].includes(location.hostname)&&!phone
if(window.CASA_HOSTED){
 const alternate=new URL(location.href)
 alternate.searchParams.set('profile',phone?'desktop':'phone')
 const lighter=$('switchProfile')
 lighter.href=alternate.href
 lighter.textContent=phone?'切换至电脑版':'加载较慢？切换至轻量版'
}
let wg=null,loadingWG=null,gpuFault=false
let closeFocus=query.get('focus')!=='off'
let preferred=query.get('engine')==='webgl'?'gpu':'webgpu'
let intendedWalk=!!query.get('walk')
$('engines').querySelector('[data-engine="rt"]').hidden=!allowNative
const rooms={living:'客厅',table:'餐厅',kitchen:'厨房',fire:'壁炉',window:'窗边',behind:'沙发旁',hall:'玄关',stairs:'楼梯口',study:'书房',guest:'一层客房',powder:'客卫',gallery:'二楼过厅',suite:'主卧',closet:'衣帽间',ensuite:'主卫',twins:'双床房',bath:'公共浴室',laundry:'洗衣区',porch:'门廊',garden:'前院',lawn:'草坪',flowers:'花坛',side:'侧花园',terrace:'后院露台',orchard:'后花园',pergola:'廊架餐区',gate:'院门口',street:'住宅立面',street2:'沿街树荫',avenue:'林荫街景',bicycle:'院墙单车',meadow:'草间视角',bloom:'花丛近景',breakfast:'餐桌近景',bedside:'床尾织物'}
const details=[['breakfast'],['bedside'],['meadow','bloom']]
const areas=[['living','table','kitchen','hall','stairs','study','guest','powder','fire','window','behind'],['gallery','suite','twins','closet','ensuite','bath','laundry'],['garden','avenue','street','porch','flowers','lawn','pergola','side','terrace','orchard','gate','bicycle','street2']]
const tour=['living','table','kitchen','study','hall','guest','powder','stairs','gallery','suite','closet','ensuite','twins','bath','laundry','porch','garden','flowers','lawn','pergola','terrace','orchard','side','gate','avenue','bicycle','street','street2','fire','window','behind']
const nameMap={dining:'餐厅',salon:'客厅',stair:'楼梯',street:'街景'}
const floors=['一层','二层','室外']
const joins=promptId=>Object.hasOwn(places,promptId)?promptId:'living'
let locationName=joins(query.get('room')),pose=preset(locationName),ev=0,zoom=closeZoom[locationName]||1,quality=query.get('quality')==='ultra'?2:query.get('quality')==='fast'?0:1,lights=true,fly=!!nearViews[locationName],freeZ=0
let engine=allowNative&&['rt','rtx'].includes(query.get('engine'))?'rt':preferred
let w=1,h=1,aspect=1,device='',nav,world,visible=false,gl,dirty=true,revision=1,motionAt=-1e6,
 lastWalk=0,moveStick=[0,0],route=[],frameStamp=0,statsStamp=0,fps=0,
 rayInfo='',rayCount=0,toastTimer,tex,changeId=0,viewId=0,displayed=''
const timer=new THREE.Timer()
const camera=new THREE.PerspectiveCamera(55,1,.028,165)
camera.up.set(0,0,1)
const full=new THREE.Scene(),flatCamera=new THREE.OrthographicCamera(-1,1,1,-1,.01,4)
flatCamera.position.z=1
const quadMat=new THREE.MeshBasicMaterial({toneMapped:false})
full.add(new THREE.Mesh(new THREE.PlaneGeometry(2,2),quadMat))
const keys=new Set(),pointers=new Map()
let resumeAt=0,requestTried=false,socketFailed=false,slowFor=0,fastFor=0,lowLatency=false
let socket=null,pending=false,retryFrame=0,settledRev=0,accum=0,serial=0,loaded=null,linkEpoch=0,
 lastView=null,rateWindow=0,rateFrames=0,lastMovingFrame=0,statsOn=query.get("stats")==="1",stage='等待首帧',beginTick=0
function toast(s,t=2600){clearTimeout(toastTimer);$('toast').textContent=s;if(s)toastTimer=setTimeout(()=>$('toast').textContent='',t)}
function hintOff(){$('hint').hidden=true}
function loader(message,n){
 $('busy').hidden=!message
 $('busyText').textContent=message
 if(n==null)$('loadBar').removeAttribute('value')
 else $('loadBar').value=n
}
function beginRequestedWalk(){
 const name=query.get('walk')
 if(requestTried||!Object.hasOwn(places,name)||nearViews[name]||name===locationName||reduce.matches)return
 requestTried=true
 const from=locationName
 setTimeout(()=>{
   if(!intendedWalk||locationName!==from||document.hidden||activeDialog()||keys.size||pointers.size||trip)return
   walkChoice=true
   for(const [i,b] of [...$('method').children].entries())b.setAttribute('aria-pressed',i===1)
   destination(name)
 },1450)
}
function changed(motion=true){
 resumeAt=0
 dirty=true;revision++
 if(!motion&&engine==='webgpu'){rayCount=0;statsStamp=-1000}
 if(motion)motionAt=performance.now()
 wake()
}
function size(){
 const b=el.getBoundingClientRect(),oldAspect=aspect
 w=Math.max(90,Math.round(b.width));h=Math.max(90,Math.round(b.height));aspect=w/h
 if(locationName==='avenue'&&!trip){
   const origin=preset('avenue',oldAspect)
   if(Math.abs(pose.pitch-origin.pitch)<1e-6&&Math.hypot(pose.x-origin.x,pose.y-origin.y)<.001){
     pose.pitch=preset('avenue',aspect).pitch
   }
 }
 const res=(phone?[840,1120,1440]:[1536,2133,3200])[quality]
 const scale=Math.min(Math.max(1,devicePixelRatio*(quality===2&&!phone?1.25:1)),res/Math.max(w,h))
 const width=Math.round(w*scale),height=Math.round(h*scale)
 gl?.setSize(width,height,false)
 wg?.renderer.setSize(width,height,false)
 camera.aspect=aspect;changed(false)
}
function activeDialog(){return !!document.querySelector('dialog[open]')}
function currentView(){
 const f=view(pose,aspect,zoom)
 camera.position.set(...f.eye)
 camera.fov=2*Math.atan(Math.hypot(...f.up))*180/Math.PI
 camera.lookAt(pose.x+f.forward[0],pose.y+f.forward[1],pose.z+f.forward[2])
 camera.updateProjectionMatrix();camera.updateMatrixWorld()
 let subject=0
 if(nearViews[locationName]){
   const [home,at]=places[locationName]
   const p=at.map((a,i)=>a-f.eye[i]),len=Math.hypot(...p)
   if(Math.hypot(...home.map((a,i)=>a-f.eye[i]))<.02&&p.reduce((v,x,i)=>v+x*f.forward[i],0)>.999*len)subject=len
 }
 return {...f,subject,exposure:eyeEV(pose)+ev,lamp:+lights,sun:1,manualEV:ev,cut:changeId,dof:closeFocus,breeze:!reduce.matches}
}
function frameDimensions(moving){
 const maxEdge=(moving?[960,1440,1920]:[1600,2240,3200])[quality]
 const px=Math.min(maxEdge,Math.sqrt(8380000*Math.max(aspect,1/aspect)),Math.max(860,Math.max(w,h)*Math.max(1,devicePixelRatio)*(moving?1:1.12)))
 return [Math.max(48,Math.round(px*Math.min(1,aspect))),Math.max(48,Math.round(px*Math.min(1,1/aspect)))]
}
function renderFrame(info,travel=false,redraw=true){
 if(displayed==='webgpu'&&wg){
   try{rayCount=wg.render(camera,currentView(),travel,quality,redraw,travel&&lowLatency)}catch(e){wg.dispose();webGPUFailure(e);return}
 }else if(displayed==='gpu'&&world)rayCount=world.render(camera,currentView(),travel,quality,redraw,travel&&lowLatency)
 else if(tex)gl.render(full,flatCamera)
 else return
 wCanvas.hidden=displayed!=='webgpu'
 if(!visible){visible=true;main.classList.add('ready');$('start').hidden=true;setTimeout(hintOff,7800);beginRequestedWalk()}
 loader('');frameStamp=performance.now()
 if(info)rayInfo=info
 if(travel){
   if(!lastMovingFrame){rateWindow=frameStamp;rateFrames=0;fps=0}
   else rateFrames++
   if(frameStamp-rateWindow>=580){fps=Math.round(1000*rateFrames/(frameStamp-rateWindow));rateFrames=0;rateWindow=frameStamp}
   const elapsed=lastMovingFrame?frameStamp-lastMovingFrame:0
   slowFor=elapsed>27?slowFor+elapsed:Math.max(0,slowFor-2*elapsed)
   fastFor=elapsed<19?fastFor+elapsed:0
   if(!lowLatency&&slowFor>185){lowLatency=true;fastFor=0}
   if(lowLatency&&fastFor>1700){lowLatency=false;slowFor=0}
   lastMovingFrame=frameStamp
 }else{lastMovingFrame=0}
}
function controls(){
 $('light').setAttribute('aria-pressed',lights)
 $('engineName').textContent=engine==='rt'?'RTX 光追':engine==='webgpu'?'WebGPU 光追':'WebGL 2 光追'
 $('exp').textContent=engine==='rt'?'在本机显卡上按当前视角计算反射与阴影。停下后自动细化。':engine==='webgpu'?'行走时自动测光，停下后细化反光、接触阴影和间接光。':(gpuFault?'本次 WebGPU 不可用，已切换到 WebGL 2。':'')+'WebGL 2 使用同一套三维场景和灯光，反射通过着色器计算。'
 for(let b of $('engines').children)b.setAttribute('aria-pressed',b.dataset.engine===engine)
 ;[...$('qualities').children].forEach((b,i)=>b.setAttribute('aria-pressed',i===quality))
 $('ev').value=ev;$('evNum').value=(ev>0?'+':'')+ev.toFixed(1)+' EV'
 $('zoom').value=zoom;$('zoomNum').value=zoom.toFixed(2)+' ×'
 $('rise').hidden=!fly;$('motion').lastElementChild.textContent=fly?'飞行':'步行'
 $('motion').querySelector('use').setAttribute('href',fly?'#fly':'#walk')
 $('closeFocus').hidden=engine!=='webgpu'||phone||quality===0
 $('closeFocus').setAttribute('aria-pressed',closeFocus)
 $('stats').setAttribute('aria-pressed',statsOn);$('perf').hidden=!statsOn
}
function updatePerf(now,force=false){
 if(!force&&now-statsStamp<270)return
 statsStamp=now
 const fpsText=now-motionAt<550?(fps>0?'渲染 '+fps+' FPS':'移动中'):rayCount?rayCount+(engine==='rt'?' 次采样':engine==='webgpu'?' 次光照采样':' 次反射采样'):'停稳'
 $('perf').textContent=rayInfo+'  '+fpsText
 $('device').textContent=(engine==='rt'?(device||'连接本机显卡') : 'Three.js r'+THREE.REVISION+' / '+(engine==='webgpu'?(wg?'WebGPU · WGSL':'WebGPU 初始化中'):'WebGL 2')+(phone?' · 移动版':''))+'　'+(rayInfo||stage)+(fps>0?'　上次移动 '+fps+' FPS':'')
}
function resetConnection(){
 linkEpoch++;if(socket){socket.onclose=null;socket.close();socket=null}
 pending=false;accum=0;settledRev=0;lastView=null
}
function useRTX(){
 resetConnection();let epoch=linkEpoch
 if(document.hidden)return
 if(!visible)loader('正在载入全屋光照')
 const s=socket=new WebSocket('ws://'+location.host+'/ray')
 s.binaryType='arraybuffer'
 let timeout
 const fail=()=>{
   if(epoch!==linkEpoch||engine!=='rt')return
   clearTimeout(timeout)
   socketFailed=true
   toast('本机光追连接中断，正在切回浏览器渲染。',4500)
   selectEngine(preferred)
 }
 s.onopen=()=>{if(epoch===linkEpoch){changed(false);stage='正在载入光追场景'}}
 s.onclose=fail;s.onerror=fail
 timeout=setTimeout(()=>{if(epoch===linkEpoch&&s.readyState!==WebSocket.OPEN)fail()},10000)
 s.onmessage=async e=>{
   if(epoch!==linkEpoch)return
   if(typeof e.data==='string'){
      const m=JSON.parse(e.data)
      if(m.error){fail();return}
      device=m.device||device;stage='正在计算光线';return
   }
   const job=lastView
   try{
     const [len,id,samples,mode,width,height]=new Uint32Array(e.data,0,6)
     if(!job||job.id!==id||len+24!==e.data.byteLength)throw Error('incomplete frame')
     if(job.zone!==changeId)return
     const pic=await createImageBitmap(new Blob([new Uint8Array(e.data,24)],{type:'image/jpeg'}),{imageOrientation:'flipY',colorSpaceConversion:'none'})
     if(epoch!==linkEpoch||job.zone!==changeId||engine!=='rt'){pic.close();return}
     if(!tex||tex.image.width!==pic.width||tex.image.height!==pic.height){
       if(tex){tex.image.close();tex.dispose()}
       tex=new THREE.Texture(pic);tex.colorSpace=THREE.SRGBColorSpace;tex.flipY=false
       tex.minFilter=THREE.LinearFilter;tex.magFilter=THREE.LinearFilter;tex.generateMipmaps=false
       quadMat.map=tex;quadMat.needsUpdate=true
     }else {tex.image.close();tex.image=pic}
     tex.needsUpdate=true
     displayed='rt';renderFrame(width+' × '+height,!!mode);socketFailed=false;rayCount=mode?0:samples
     if(!mode&&job.rev===revision){if(job.base>0&&samples<=job.base)resumeAt=performance.now()+400+Math.random()*1400;settledRev=job.rev;accum=samples}
     else{settledRev=0;accum=0}
   }catch(err){console.warn(err);fail()}
   finally{if(epoch===linkEpoch)pending=false}
 }
}
function requestRay(now){
 if(socket?.readyState!==WebSocket.OPEN||pending||document.hidden)return
 const moving=now-motionAt<128
 if(!dirty&&(moving||now<resumeAt))return
 let target=[24,64,128][quality]
 if(!dirty&&settledRev===revision&&accum>=target)return
 const [width,height]=frameDimensions(moving)
 const base=moving||settledRev!==revision?0:accum
 const id=++serial
 lastView={rev:revision,id,zone:changeId,base}
 const count=moving?[1,2,3][quality]:Math.min(target-base,base===0?3:8)
 const command={...currentView(),width,height,id,count,moving,base}
 pending=true;dirty=false;beginTick=now
 socket.send(JSON.stringify(command))
}
function setupGL(){
 if(gl)return
 gl=new THREE.WebGLRenderer({canvas:el,alpha:false,antialias:false,powerPreference:phone?'default':'high-performance'})
 gl.outputColorSpace=THREE.SRGBColorSpace
 size()
}
function webGPUFailure(err){
 console.error('WebGPU',err)
 const handle=engine==='webgpu'
 wg=null;loadingWG=null;gpuFault=true
 if(handle){
   toast('WebGPU 未能启动，正切换到 WebGL 2。',8000)
   selectEngine('gpu')
 }
}
async function selectEngine(mode){
 if(mode==='rt'&&engine==='rt'&&socket?.readyState===1)return
 if(mode!=='rt')preferred=mode
 if(mode==='rt'&&!allowNative)mode=preferred
 engine=mode;fps=0;slowFor=0;fastFor=0;lowLatency=false;lastMovingFrame=0;rayInfo='';rayCount=0;changeId++;const turn=++viewId
 controls();resetConnection()
 // Keep only one complete model resident on memory-constrained phones.
 if(phone&&mode==='webgpu'&&world){
   world.release();world=null;loaded=null
 }
 if(phone&&mode==='gpu'&&wg){
   wg.dispose();wg=null;loadingWG=null
 }
 if(mode==='webgpu'){
   try{
     if(!wg){
       loader('正在连接 WebGPU',0)
       loadingWG??=import('./webgpu.js').then(({startWebGPU})=>startWebGPU(wCanvas,phone,(n,phase)=>{
         if(engine==='webgpu')loader(phase,n)
       },webGPUFailure)).catch(e=>{loadingWG=null;throw e})
       wg=await loadingWG
     }
     if(mode!==engine||turn!==viewId)return
     gpuFault=false;size();displayed='webgpu';changed(false);controls()
   }catch(err){if(turn===viewId)webGPUFailure(err)}
   return
 }
 try{
   setupGL()
   if(mode==='rt'){loader('正在接入本机 RTX');useRTX();changed(false);return}
   if(!world){
     loader('正在载入 WebGL 2 场景',0)
     loaded??=import('./world.js').then(({loadWorld})=>loadWorld(gl,(n,stage)=>{
       if(engine==='gpu')loader(stage,n)
     },phone)).catch(e=>{loaded=null;throw e})
     world=await loaded
   }
   if(engine!==mode||turn!==viewId)return
   displayed='gpu';rayCount=0;changed(false);loader('')
 }catch(e){
   console.error(e);loader('');if(turn===viewId&&mode==='gpu'&&allowNative&&!socketFailed&&gl){
       toast('WebGL 2 加载失败，正在启用本机 RTX。',6000)
       selectEngine('rt')
   }else{
       loader('当前设备未能载入场景')
       toast('请检查浏览器硬件加速或重新加载移动版。',16000)
   }
 }
}
function setFly(value){
 if(!value){
  if(nearViews[locationName])zoom=1
  const p=nav.nearest({...pose,level:pose.z>3.86&&pose.x>=-6.58&&pose.x<=7.38&&pose.y>-.9&&pose.y<8.51?1:0})
  if(p)Object.assign(pose,{x:p.x,y:p.y,z:p.z,level:p.level})
  else pose=preset(locationName||'living',aspect)
 }
 fly=value;freeZ=0;cancelTrip();controls();changed()
 if(value)toast('自由飞行　E 上升，Q 下降',2200)
}
function jump(id){
 locationName=joins(id);pose=preset(locationName,aspect)
 zoom=closeZoom[locationName]||1;fly=!!nearViews[locationName];cancelTrip();freeZ=0
 changeId++;motionAt=-1e6;controls();changed(false);locate();hintOff()
}
function adjacent(dir){jump(tour[(tour.indexOf(nearViews[locationName]||locationName)+dir+tour.length)%tour.length])}
function toggleLamp(){lights=!lights;controls();changed(false);toast(lights?'已开启室内灯':'已关闭室内灯',1100)}
function present(dialog){clearInput();$(dialog).showModal()}
function screenshot(){
 if(!visible||displayed!==engine)return
 const filename='橙花庭院-'+$('current').textContent+'-'+Date.now()+'.png'
 if(displayed==='webgpu'&&wg)wg.show();else if(displayed==='gpu'&&world)world.show();else if(tex)gl.render(full,flatCamera)
 const surface=displayed==='webgpu'?wCanvas:el
 const resolution=surface.width+' × '+surface.height
 toast('正在生成 '+resolution+' 原图…',30000)
 surface.toBlob(blob=>{
   if(!blob){toast('没有取得画面，请停稳后重试。');return}
   const url=URL.createObjectURL(blob)
   const preview=document.createElement('a')
   preview.href=url;preview.target='_blank';preview.rel='noopener'
   preview.textContent='查看原图'
   const save=document.createElement('a')
   save.href=url;save.download=filename;save.textContent='下载 PNG'
   // A browser may queue a download or ask about multiple files. Do not
   // revoke a large frame immediately, or claim the browser saved it.
   toast('已生成 '+resolution+'　',22000)
   $('toast').append(preview,'　',save)
   save.click()
   setTimeout(()=>URL.revokeObjectURL(url),120000)
 },'image/png')
}

let floorIndex=-1,mapIndex=0,mapTiles=[],rects=[]
let trip=null, walkChoice=false,labels=[]
function cancelTrip(){
 route=[];trip=null
 $('endWalk').hidden=true
}
function destination(name,point){
 const p=name?preset(name,aspect):point
 if($('rooms').open)$('rooms').close()
 if(!walkChoice){
   if(name)return jump(name)
   cancelTrip();Object.assign(pose,p);fly=false;locationName='';changeId++;motionAt=-1e6;controls();locate();changed(false);return
 }
 if(fly){setFly(false);zoom=1;controls()}
 const target=nav.nearest({x:p.x,y:p.y,level:p.level})
 const path=target?nav.route({x:pose.x,y:pose.y,level:pose.level},target):null
 if(!path){toast('未找到可行走的路线，可以选择直接到达。');return}
 cancelTrip();hintOff()
 route=path.slice(1)
 trip={name,p,face:!reduce.matches,arriving:0};wake()
 $('endWalk').hidden=false
 $('endWalk').firstElementChild.textContent=name?'走向'+rooms[name]:'前往选中位置'
 el.focus({preventScroll:true})
}
function guideCamera(dt){
 if(!trip)return 1
 const {name,p,face}=trip
 if(!face){if(!route.length){locationName=name||'';cancelTrip();locate()}return 1}
 let aim=null,tilt=0
 if(route.length){
   let a=pose,dist=.91
   for(let q of route){
     const v=Math.hypot(q.x-a.x,q.y-a.y,q.z-a.z)
     if(v>dist){
       const t=dist/v;aim={x:a.x+(q.x-a.x)*t,y:a.y+(q.y-a.y)*t,z:a.z+(q.z-a.z)*t}
       break
     }else{a=q;dist-=v}
   }
   const q=aim||route.at(-1),dx=q.x-pose.x,dy=q.y-pose.y,dz=q.z-pose.z
   const span=Math.hypot(dx,dy)
   aim=span>.008?Math.atan2(dx,dy):pose.yaw
   tilt=clamp(-.105+.70*Math.atan2(dz,Math.max(.3,span)),-.447,.19)
   // Start looking into the destination before reaching the last doorway.
   if(name&&route.length<=3&&pose.level===p.level){
      let distance=0,a=pose
      for(const s of route){distance+=Math.hypot(a.x-s.x,a.y-s.y,a.z-s.z);a=s}
      const t=clamp(1-distance/1.43,0,1)
      let delta=Math.atan2(Math.sin(p.yaw-aim),Math.cos(p.yaw-aim))
      if(Math.abs(delta)<2.7){
        aim+=delta*t*t*(3-2*t)
        tilt+=(p.pitch-tilt)*t
      }
   }
 }else{
   aim=name?p.yaw:pose.yaw
   tilt=name?(p.pitch):-.05
   trip.arriving+=dt
 }
 const turn=Math.atan2(Math.sin(aim-pose.yaw),Math.cos(aim-pose.yaw))
 const blend=1-Math.exp(-dt*6.2)
 pose.yaw+=clamp(turn*blend,-2.34*dt,2.34*dt)
 pose.pitch+=clamp((tilt-pose.pitch)*blend,-1.48*dt,1.48*dt)
 if(!route.length&&((Math.abs(turn)<.007&&Math.abs(tilt-pose.pitch)<.007)||trip.arriving>2.1)){
   pose.yaw=aim;pose.pitch=tilt;locationName=name||'';cancelTrip()
 }
 changed()
 return clamp(1.22-Math.abs(turn)*.71,.02,1)
}
function makePlan(page){
 const box=page===2?[-13,-20.75,27,35.95]:[-7.34,-1.55,15.5,10.86]
 const size=page===2?520:602
 const [left,low,wide,deep]=box
 const tile=document.createElement('canvas');tile.width=size;tile.height=Math.round(size*deep/wide)
 const ctx=tile.getContext('2d'),img=ctx.createImageData(size,tile.height)
 for(let j=0;j<tile.height;j++)for(let i=0;i<size;i++){
   const x=left+i/size*wide,y=low+deep-j/tile.height*deep
   const zone=nav.location(x,y,0)
   const house=['suite','salon','kitchen','dining','hall','guest','powder','study'].includes(zone)
   const entry=page===2||house
   if(!entry)continue
   const c=nav.clearance(x,y,page===1?1:0),stair=nav.clearance(x,y,2)
   const rgb=stair&&page!==2?[201,164,110]:page===2&&house?[61,83,72]:c>0?(c<2?[150,164,146]:[253,252,240]):page===2?(zone==='street'?[187,196,181]:[128,151,122]):[86,105,93]
   img.data.set([...rgb,255],(j*size+i)*4)
 }
 ctx.putImageData(img,0,0)
 return {tile,box}
}
function mapDisplay(c,page,expanded){
 const {tile,box:[l,b,width,height]}=mapTiles[page]??=makePlan(page)
 const ctx=c.getContext('2d'),w=c.width,h=c.height
 const s=Math.min((w-8)/width,(h-6)/height),u=(w-width*s)/2,v=(h+height*s)/2
 ctx.clearRect(0,0,w,h)
 ctx.drawImage(tile,u,v-height*s,width*s,height*s)
 const x0=u-l*s,y0=v+b*s
 if(expanded){
  rects=[x0,y0,s];labels=[]
  ctx.textAlign='center';ctx.textBaseline='middle';ctx.font='bold 19px "Microsoft Yahei",sans-serif'
  for(const id of areas[page]){
    if(['behind','fire','window','street2','bicycle','gate','lawn','flowers','side','porch'].includes(id))continue
    const labelPos={living:[4.48,2.28],table:[3.91,5.8],kitchen:[6.09,7.39],hall:[-.57,2.16],stairs:[1.05,6.21],study:[-4.37,1.55],guest:[-4.26,5.9],powder:[.0,4.83],suite:[4.55,2.52],bath:[-5.02,5.85],laundry:[-2.9,7.43],twins:[-4.28,1.95],gallery:[-.46,3.8],closet:[3.17,6.63],ensuite:[6.14,6.64],garden:[.13,-6.33],terrace:[2.89,9.50],orchard:[-.48,13.0],avenue:[-3.5,-15.12],street:[4.4,-15.12]}
    const [x,y]=labelPos[id]||places[id][0];let t=rooms[id],sz=ctx.measureText(t).width+15
    labels.push({id,x:x0+x*s,y:y0-y*s,w:sz});ctx.fillStyle='#fffcf4ed';ctx.fillRect(x0+x*s-sz*.5,y0-y*s-15,sz,30)
    ctx.fillStyle='#213f33';ctx.fillText(t,x0+x*s,y0-y*s)
  }
 }
 if(page===floorIndex){
    ctx.save();ctx.translate(x0+s*pose.x,y0-s*pose.y);ctx.rotate(pose.yaw)
    ctx.beginPath();ctx.moveTo(0,-21);ctx.lineTo(14,14);ctx.lineTo(0,9);ctx.lineTo(-14,14);ctx.closePath()
    ctx.lineWidth=4;ctx.strokeStyle='#fffdf5';ctx.fillStyle='#be4a23';ctx.stroke();ctx.fill();ctx.restore()
 }
}
function locate(){
 const k=nav.location(pose.x,pose.y,pose.level)
 floorIndex=pose.level===2?(pose.z<3.5?0:1):pose.level===1?1:['garden','orchard','terrace','pergola','side','porch','street'].includes(k)?2:0
 const [[x,y,z]]=places[locationName]||[[1e3,1e3,1e3]]
 const atView=Math.hypot(x-pose.x,y-pose.y,z-pose.z)<(locationName==='living'?.66:.24)
 const room=atView?rooms[locationName]:nameMap[k]||rooms[k]||'庭院';if($('current').textContent!==room)$('current').textContent=room
 $('floorTag').textContent=floors[floorIndex]
 mapDisplay($('compass'),floorIndex,false)
}
function fillPage(p){
 mapIndex=p;[...$('roomFilter').children].forEach((e,i)=>e.setAttribute('aria-pressed',i===p))
 const box=$('roomList');box.replaceChildren()
 for(const name of walkChoice?areas[p]:areas[p].concat(details[p])){
   const b=document.createElement('button'),img=document.createElement('img')
   img.src='./views/room-'+name+'.jpg';img.alt='';img.width=416;img.height=234;img.decoding='async'
   b.append(img,document.createTextNode(rooms[name]))
   if(name===locationName)b.setAttribute('aria-current','true')
   b.onclick=()=>destination(name)
   box.append(b)
 }
 mapDisplay($('plan'),p,true)
}
function showPlan(){$("plan").nextElementSibling.textContent="选择空间，或点选图中的浅色区域";fillPage(floorIndex);present('rooms')}
function planPoint(e){
 const [x0,y0,s]=rects,c=$('plan'),bounds=c.getBoundingClientRect()
 const x=((e.clientX-bounds.left)*c.width/bounds.width-x0)/s
 const y=(y0-(e.clientY-bounds.top)*c.height/bounds.height)/s
 const label=labels.find(t=>Math.abs(x0+x*s-t.x)<=t.w*.5+2&&Math.abs(y0-y*s-t.y)<17)
 if(label){destination(label.id);return}
 const level=mapIndex===1?1:0
 const p=nav.nearest({x,y,level:mapIndex!==2&&nav.clearance(x,y,2)?2:level})
 if(!p){
    let best=null,d=.98
    for(const name of areas[mapIndex]){const a=preset(name),distance=Math.hypot(a.x-x,a.y-y);if(distance<d){d=distance;best=name}}
    if(best){destination(best);return}
    $('plan').nextElementSibling.textContent='这里有家具或墙体，请点附近的浅色区域';return
 }
 $('plan').nextElementSibling.textContent='选择空间，或点选图中的浅色区域'
 destination(null,p)
}
function walkTo(ex,ey){
 if(fly)return
 cancelTrip();const frame=currentView()
 const x=2*ex/w-1,y=1-2*ey/h+frame.bias
 const d=frame.forward.map((v,k)=>v+frame.right[k]*x+frame.up[k]*y)
 if(d[2]>-.045){toast('双击可见的地面即可前往',1150);return}
 const t=(nav.ground(pose.x,pose.y,pose.level)-pose.z)/d[2]
 const point={x:pose.x+d[0]*t,y:pose.y+d[1]*t,level:pose.level}
 if(t>20){toast('目标较远，可从平面图选位置',1500);return}
 const p=nav.nearest(point);if(!p){toast('请点选空地',1100);return}
 const path=nav.route({...pose},p)
 if(!path){toast('这里没有可走的通道',1400);return}
 if(reduce.matches){Object.assign(pose,p);changeId++;changed(false);locate();return}
 route=path.slice(1);hintOff();wake()
}
const travelCodes=['KeyW','KeyS','KeyA','KeyD','KeyE','KeyQ','ArrowLeft','ArrowRight','ArrowUp','ArrowDown','ShiftLeft','ShiftRight']
function walk(dt){
 if(activeDialog())return
 const pressed=k=>Number(keys.has(k))
 const forward=pressed('KeyW')-pressed('KeyS')+moveStick[1],side=pressed('KeyD')-pressed('KeyA')+moveStick[0],height=pressed('KeyE')-pressed('KeyQ')+freeZ
 const turn=pressed('ArrowRight')-pressed('ArrowLeft'),pitch=pressed('ArrowUp')-pressed('ArrowDown')
 const pace=dt*((pressed('ShiftLeft')||pressed('ShiftRight'))?3.05:1.46)
 let update=false
 if(turn||pitch){if(trip)cancelTrip();pose.yaw+=turn*dt*1.64;pose.pitch=clamp(pose.pitch+pitch*dt*1.32,-1.51,1.51);update=true}
 if(forward||side||(height&&fly)){
  const l=pace/Math.max(1,Math.hypot(forward,side))
  const dx=(forward*Math.sin(pose.yaw)+side*Math.cos(pose.yaw))*l,dy=(forward*Math.cos(pose.yaw)-side*Math.sin(pose.yaw))*l
  cancelTrip()
  if(fly){
   pose.x=clamp(pose.x+dx,-28,28);pose.y=clamp(pose.y+dy,-26,22);pose.z=clamp(pose.z+height*pace,.22,15)
   pose.level=pose.z>=3.76&&pose.x>-6.6&&pose.x<7.4&&pose.y>-.91&&pose.y<8.55?1:0
   update=true
  }else{
   const p=nav.move(pose,dx,dy)
   if(Math.hypot(p.x-pose.x,p.y-pose.y)>.00001){Object.assign(pose,p);update=true;lastWalk=performance.now()}
   else if(performance.now()-lastWalk>2800){toast('前方有阻挡，可侧移或按 F 自由飞行',1650);lastWalk=performance.now()}
  }
 }
 const steering=trip?guideCamera(dt):1
 if(route.length){
   let left=pace*steering
   while(left>0&&route.length){
      const p=route[0],l=Math.hypot(p.x-pose.x,p.y-pose.y,p.z-pose.z)
      if(l<=left){Object.assign(pose,p);route.shift();left-=l}
      else{const t=left/l;for(let k of ['x','y','z'])pose[k]+=(p[k]-pose[k])*t;left=0}
   }
   update=true
 }
 if(update){hintOff();changed()}
}
function clearInput(){
 keys.clear();pointers.clear();moveStick=[0,0];$('knob').style.transform='';el.classList.remove('grabbing');cancelTrip();freeZ=0
}
function hideUI(state){
 main.classList.toggle('clean',state);$('showUI').hidden=!state
 if(state)el.focus({preventScroll:true})
}
function interactions(){
 const lookAround=(dx,dy,pointerType)=>{
    if(trip)trip.face=false
    // A mouse steers the camera. A finger drags the scene under it.
    const gain=(pointerType==='mouse'?1:-1)*1.45/Math.min(w,h)/zoom
    pose.yaw+=dx*gain
    pose.pitch=clamp(pose.pitch-dy*gain,-1.515,1.515)
    changed();hintOff()
 }
 const gap=()=>{const [a,b]=pointers.values();return Math.hypot(a.x-b.x,a.y-b.y)}
 el.addEventListener('pointerdown',e=>{
  if(e.button!==0)return
  intendedWalk=false
  el.focus({preventScroll:true});el.setPointerCapture(e.pointerId);pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});el.classList.add('grabbing')
 })
 el.addEventListener('pointermove',e=>{
  let a=pointers.get(e.pointerId);if(!a)return
  const old=pointers.size===2?gap():0,dx=e.clientX-a.x,dy=e.clientY-a.y
  a.x=e.clientX;a.y=e.clientY
  if(old>0){zoom=clamp(zoom*gap()/old,.83,1.6);controls();changed()}else lookAround(dx,dy,e.pointerType)
 })
 el.onlostpointercapture=e=>{pointers.delete(e.pointerId);if(!pointers.size)el.classList.remove('grabbing')}
 el.ondblclick=e=>walkTo(e.clientX,e.clientY)
 el.onwheel=e=>{e.preventDefault();zoom=clamp(zoom*Math.exp(-clamp(e.deltaY,-160,160)*.001),.83,1.6);controls();changed()}
 const pad=$('stick')
 function movePad(e){
  const r=pad.getBoundingClientRect(),x=e.clientX-r.x-r.width/2,y=e.clientY-r.y-r.height/2,d=Math.max(1,Math.hypot(x,y))
  const radius=Math.min(d,r.width*.29)
  moveStick=[x/d*radius/(r.width*.29),-y/d*radius/(r.width*.29)]
  $('knob').style.transform='translate('+(x/d*radius)+'px,'+(y/d*radius)+'px)'
  cancelTrip();hintOff()
 }
 pad.onpointerdown=e=>{pad.setPointerCapture(e.pointerId);movePad(e);wake()}
 pad.onpointermove=e=>{if(pad.hasPointerCapture(e.pointerId))movePad(e)}
 pad.onlostpointercapture=()=>{$('knob').style.transform='';moveStick=[0,0]}
 for(const name of ['asc','desc']){
   const b=$(name);b.onpointerdown=e=>{b.setPointerCapture(e.pointerId);freeZ=name==='asc'?1:-1;wake()}
   b.onlostpointercapture=()=>{freeZ=0}
 }
 window.addEventListener('keydown',e=>{
    intendedWalk=false
    if(e.altKey||e.metaKey||e.ctrlKey||activeDialog())return
    if(travelCodes.includes(e.code)){
       e.preventDefault()
       if(!keys.has(e.code)){keys.add(e.code);wake()}
       return
    }
    if(e.repeat)return
    switch(e.code){
      case 'KeyF':setFly(!fly);break
      case 'KeyM':showPlan();break
      case 'KeyL':toggleLamp();break
      case 'KeyH':hideUI(!main.classList.contains('clean'));break
      case 'KeyT':selectEngine(allowNative?(engine==='rt'?preferred:'rt'):engine==='gpu'?'webgpu':'gpu');break
      case 'KeyR':jump('living');break
      case 'Slash':present('guide');break
      case 'Escape':cancelTrip();hideUI(false);break
    }
 })
 window.addEventListener('keyup',e=>{
    if(!keys.has(e.code))return
    if(started&&!document.hidden&&performance.now()-lastStep>6)step()
    keys.delete(e.code)
 })
 window.addEventListener('blur',clearInput)
 document.addEventListener('fullscreenchange',()=>{$('screen').setAttribute('aria-label',document.fullscreenElement?'退出全屏':'全屏显示')})
 $('endWalk').onclick=cancelTrip
 ;[...$('method').children].forEach((b,i)=>b.onclick=()=>{
   walkChoice=!!i;fillPage(mapIndex)
   ;[...$('method').children].forEach((c,k)=>c.setAttribute('aria-pressed',k===i))
 })
 $('motion').onclick=()=>setFly(!fly)
 $('light').onclick=toggleLamp;$('resetBtn').onclick=()=>jump('living')
 $('locations').onclick=showPlan;$('mini').onclick=showPlan;$('plan').onclick=planPoint
 $('next').onclick=()=>adjacent(1);$('previous').onclick=()=>adjacent(-1)
 $('screen').onclick=async()=>{
    try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen()}
    catch{toast('当前窗口不支持切换全屏')}
 }
 $('optics').onclick=()=>{updatePerf(performance.now(),true);present('controls')}
 $('capture').onclick=screenshot;$('help').onclick=()=>present('guide')
 $('clearUi').onclick=()=>{$('controls').close();hideUI(true)}
 $('showUI').onclick=()=>hideUI(false)
 $('closeFocus').onclick=()=>{closeFocus=!closeFocus;controls();changed(false)}
 $('stats').onclick=()=>{statsOn=!statsOn;controls()}
 ;[...$('roomFilter').children].forEach((b,i)=>b.onclick=()=>fillPage(i))
 ;[...$('engines').children].forEach(b=>b.onclick=()=>{const next=b.dataset.engine;$('controls').close();selectEngine(next)})
 ;[...$('qualities').children].forEach((b,i)=>b.onclick=()=>{quality=i;controls();size()})
 $('ev').oninput=e=>{ev=+e.target.value;controls();changed()}
 $('zoom').oninput=e=>{zoom=+e.target.value;controls();changed()}
 window.addEventListener('resize',size)
 el.addEventListener('webglcontextlost',e=>{e.preventDefault();if(engine==='webgpu')return;clearInput();resetConnection();loader('显卡正在恢复')})
 el.addEventListener('webglcontextrestored',()=>{size();if(engine==='rt')useRTX();else if(engine==='gpu'){displayed='gpu';changed(false)}})
 document.addEventListener('visibilitychange',()=>{
    if(document.hidden){clearTimeout(fallbackTick);fallbackTick=0;clearInput();clearTimeout(retryFrame);retryFrame=setTimeout(()=>{if(document.hidden)resetConnection()},16000)}
    else {clearTimeout(retryFrame);if(engine==='rt'&&!socket)useRTX();if(displayed==='webgpu'&&wg&&visible){wg.show();wake()}else changed(false)}
 })
 window.addEventListener('pagehide',()=>{resetConnection();clearInput()})
 window.addEventListener('pageshow',e=>{if(e.persisted&&engine==='rt')useRTX()})
}

// Normally advance once per display refresh. Some drivers intermittently pace
// even a visible canvas at 1 Hz. Keep input, navigation and pending GPU samples
// progressing between such callbacks; no timer work once still or hidden.
let fallbackTick=0,lastStep=-Infinity,started=false
const drawingSize=new THREE.Vector2()
function wantsWork(){
 if(document.hidden)return false
 if(dirty||keys.size||route.length||trip||moveStick[0]||moveStick[1]||freeZ)return true
 if(engine==='rt')return !!socket&&(pending||settledRev!==revision||accum<[24,64,128][quality])
 const goal=engine==='webgpu'&&phone?[6,12,20]:[5,20,48]
 return !!(engine==='webgpu'?wg:world)&&rayCount<goal[quality]
}
function wake(){
 if(!started||fallbackTick||document.hidden)return
 fallbackTick=setTimeout(catchUp,phone?31:21)
}
function catchUp(){
 fallbackTick=0
 if(!wantsWork())return
 if(performance.now()-lastStep>=(phone?28:17))step()
 wake()
}
function run(){
 requestAnimationFrame(run)
 if(document.hidden)return
 const t=performance.now()
 if(t-lastStep>=4)step()
 if(wantsWork())wake()
}
function step(){
 lastStep=performance.now()
 if(document.hidden||(engine!=='webgpu'&&gl?.getContext().isContextLost()))return
 timer.update()
 const dt=clamp(timer.getDelta(),0,trip ? .35 : .096),now=performance.now()
 if(trip&&dt>.05){
   const steps=Math.ceil(dt/.035)
   for(let j=0;j<steps;j++)walk(dt/steps)
 }else walk(dt)
 if(dirty)locate()
 if(engine==='rt'){
   if(pending&&now-beginTick>37000){resetConnection();toast('正在重新连接光追服务');useRTX()}
   requestRay(now)
 }else if(engine==='webgpu'){
   if(wg&&wg.canDraw()&&(dirty||(now-motionAt>=115&&rayCount<(phone?[6,12,20]:[5,20,48])[quality]))){
     const d=wg.renderer.getDrawingBufferSize(drawingSize)
     displayed='webgpu';renderFrame(d.x+' × '+d.y,now-motionAt<115,dirty);dirty=false
   }
 }else if(world&&(dirty||(now-motionAt>=115&&rayCount<[5,20,48][quality]))){
   const d=gl.getDrawingBufferSize(drawingSize)
   displayed='gpu';renderFrame(d.x+' × '+d.y,now-motionAt<115,dirty);dirty=false
 }
 updatePerf(now)
}
async function mainScene(){
 if(!window.CasaNavigation&&document.readyState==='loading')await new Promise(ok=>window.addEventListener('DOMContentLoaded',ok,{once:true}))
 nav=await window.CasaNavigation.open()
 timer.connect(document);size();interactions();controls();locate()
 await selectEngine(engine)
 started=true;wake();requestAnimationFrame(run)
}
mainScene().catch(err=>{console.error(err);loader('');$('start').hidden=true;toast('未能初始化 3D 视图，请在启用硬件加速的 Chrome 中重试。',60000)})
