// Run on localhost. The browser controls a camera, never host paths, programs or shaders.
import http from 'node:http'
import path from 'node:path'
import fs from 'node:fs'
import {WebSocketServer,WebSocket} from 'ws'
import {fileURLToPath} from 'node:url'
import {engine} from './ray.mjs'
const root=fileURLToPath(new URL('.',import.meta.url))
const port=Number(process.env.NEROLI_PORT||43218)
const host='127.0.0.1'
const domains=new Set([host+':'+port,'localhost:'+port])
const types={html:'text/html',mjs:'text/javascript',js:'text/javascript',css:'text/css',json:'application/json',jpg:'image/jpeg',png:'image/png',svg:'image/svg+xml',webp:'image/webp',bin:'application/octet-stream',z:'application/octet-stream'}
const server=http.createServer((req,res)=>{
 const fail=code=>{res.writeHead(code);res.end()}
 if(!domains.has(req.headers.host))return fail(403)
 if(req.method!=='GET'&&req.method!=='HEAD')return fail(405)
 let url
 try{url=new URL(req.url,'http://localhost').pathname}catch{return fail(400)}
 if(url==='/')url='/index.html'
 let file,cache='no-cache'
 if(/^\/[a-zA-Z0-9_-]+\.(js|css|html|svg|json|jpg|webp|png)$/.test(url))file='app'+url
 else if(/^\/three\/(three\.core|three\.module)\.js$/.test(url))file='node_modules/three/build/'+url.split('/').at(-1)
 else if(/^\/scene\/[a-zA-Z0-9_-]+\.(bin|z|json)$/.test(url)){file='assets/chunks/'+url.split('/').at(-1);cache='private, max-age=3600'}
 else if(/^\/views\/[a-zA-Z0-9_-]+\.jpg$/.test(url))file='captures/'+url.split('/').at(-1)
 else return fail(404)
 const target=path.join(root,file)
 fs.stat(target,(err,info)=>{
   if(err||!info.isFile())return fail(404)
   const etag='"'+info.size+'-'+Math.trunc(info.mtimeMs)+'"'
   if(req.headers['if-none-match']===etag){res.writeHead(304);return res.end()}
   const ext=file.split('.').at(-1)
   res.writeHead(200,{'Content-Type':types[ext]||'application/octet-stream','Content-Length':info.size,
      'Referrer-Policy':'no-referrer','Cross-Origin-Resource-Policy':'same-origin','X-Content-Type-Options':'nosniff',
      'Cache-Control':cache,ETag:etag,...(ext==='z'?{'Content-Encoding':'gzip'}:{})})
   if(req.method==='HEAD')return res.end()
   const input=fs.createReadStream(target)
   input.once('error',()=>res.destroy());res.on('close',()=>input.destroy());input.pipe(res)
 })
})
const wss=new WebSocketServer({noServer:true,perMessageDeflate:false,maxPayload:2048})
server.on('upgrade',(req,sock,head)=>{
 if(!domains.has(req.headers.host)||req.url!=='/ray'||req.headers.origin!=='http://'+req.headers.host||wss.clients.size>=6){sock.destroy();return}
 wss.handleUpgrade(req,sock,head,ws=>wss.emit('connection',ws,req))
})
let rt=null,owner=null,busy=false,idle=null,active=new Set(),timer,epoch=0
function send(ws,body){if(ws.readyState===WebSocket.OPEN)ws.send(typeof body==='string'||Buffer.isBuffer(body)?body:JSON.stringify(body))}
function stop(){if(rt){rt.stop();rt=null}owner=null;clearTimeout(timer)}
function acquire(){
  clearTimeout(idle)
  if(rt&&!rt.closed)return rt
  const e=rt=engine()
  timer=setTimeout(()=>{if(e===rt&&!e.closed)e.stop('显卡初始化超时')},45000)
  e.ready.then(()=>clearTimeout(timer),()=>clearTimeout(timer))
  return e
}
function finite(v,min,max){if(!Number.isFinite(v)||v<min||v>max)throw Error('相机参数超出范围');return v}
function vector(v,min,max){if(!Array.isArray(v)||v.length!==3)throw Error('相机坐标不完整');return v.map(x=>finite(x,min,max))}
function parse(q){
 const width=Math.round(finite(q.width,48,3840)),height=Math.round(finite(q.height,48,3840))
 if(width*height>8460000)throw Error('分辨率超出范围')
 const eye=vector(q.eye,-110,110),forward=vector(q.forward,-1.01,1.01),up=vector(q.up,-4,4),right=vector(q.right,-5,5)
 if(Math.hypot(...forward)<.98||Math.hypot(...up)<.05||Math.hypot(...right)<.05)throw Error('相机方向不完整')
 return {width,height,eye,forward,up,right,id:finite(q.id,0,4294967295)>>>0,count:Math.round(finite(q.count,1,8)),exposure:finite(q.exposure,-6,7),bias:finite(q.bias,-.9,.9),lamp:finite(q.lamp,0,1.25),sun:finite(q.sun,0,1.2),mode:q.moving?3:0,base:Math.round(finite(q.base,0,1024))}
}
async function pump(){
 if(busy)return;busy=true
 while(active.size){
  const ws=active.values().next().value;active.delete(ws)
  if(ws.readyState!==1||!ws.job)continue
  try{
    const q=ws.job;ws.job=null
    const e=acquire()
    const name=await e.ready
    if(ws.readyState!==1)continue
    if(!ws.device){send(ws,{device:name});ws.device=name}
    if(owner!==ws){q.base=0;q.mode&=1}
    owner=ws
    const data=await e.frame(q)
    if(!ws.job&&ws.readyState===1)send(ws,data)
  }catch(err){console.error('render',err.message);send(ws,{error:'本机光追暂不可用，可切回 Three.js'})}
 }
 busy=false
}
wss.on('connection',ws=>{
 ws.on('message',data=>{
   try{ws.job=parse(JSON.parse(data.toString()));active.add(ws);void pump()}
   catch(err){send(ws,{error:'无效的视角参数'})}
 })
 ws.on('error',()=>ws.close())
 ws.on('close',()=>{
    ws.job=null;active.delete(ws)
    if(owner===ws)owner=null
    if(!wss.clients.size)idle=setTimeout(()=>{if(!wss.clients.size)stop()},20000)
 })
})
server.on('error',e=>{stop();console.error(e.message);process.exitCode=1})
server.listen(port,host,()=>console.log('Casa Neroli  http://'+host+':'+port+'/'))
function close(){for(const ws of wss.clients)ws.close();stop();server.close();process.exit(0)}
process.on('SIGINT',close);process.on('SIGTERM',close);process.on('exit',stop)
