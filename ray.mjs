import {spawn} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('.',import.meta.url));
export function engine(sceneRoot=root){
 const env={...process.env,PATH:path.join(process.env.CUDA_PATH||'D:/cuda','bin')+';'+process.env.PATH}
 const exe=spawn(path.join(sceneRoot,'.build','neroli.exe'),[],{stdio:['pipe','pipe','pipe'],cwd:sceneRoot,env,windowsHide:true})
 let pending=null,closed=false,log='',device='',readyOK,readyFail,live=false
 const ready=new Promise((a,b)=>{readyOK=a;readyFail=b})
 const stop=(why='渲染会话结束')=>{
   if(closed)return
   closed=true
   const err=Error(why)
   if(!live)readyFail(err)
   if(pending)pending.reject(err)
   pending=null;exe.kill()
 }
 exe.on('error',e=>stop(e.message))
 exe.on('exit',code=>stop('RTX 退出 '+code+' '+log.slice(-190)))
 exe.stdin.on('error',err=>stop(err.message))
 exe.stderr.setEncoding('utf8');exe.stderr.on('data',s=>{
   log=(log+s).slice(-2000);process.stderr.write(s);device=log.match(/DEVICE ([^\r\n]+)/)?.[1]||device
   if(log.includes('READY')&&!live){live=true;readyOK(device)}
 })
 exe.stdout.on('data',buf=>{
  if(!pending||!pending.head)return stop('意外的帧头')
  let i=0
  if(pending.used<24){
     let n=Math.min(24-pending.used,buf.length)
     buf.copy(pending.head,pending.used,0,n);i=n;pending.used+=n;
     if(pending.used<24)return;
     const nbytes=pending.head.readUInt32LE(0)
     if(!nbytes||nbytes>50000000)return stop('无效的帧长')
     pending.raw=Buffer.allocUnsafe(24+nbytes);pending.head.copy(pending.raw);
  }
  pending.used+=buf.copy(pending.raw,pending.used,i)
  if(pending.used===pending.raw.length){const job=pending;pending=null;job.resolve(job.raw)}
 })
 const frame=async job=>{
   await ready;if(pending||closed)throw Error('渲染会话忙')
   const b=new ArrayBuffer(96),f=new Float32Array(b),u=new Uint32Array(b);
   const {width,height,id,count,eye,exposure,forward,lamp,right,sun,up,bias,mode,base}=job
   u.set([width,height,id,count]);f.set([...eye,exposure,...forward,lamp,...right,sun,...up,bias],4)
   u.set([mode,base,job.seed??(mode?id:1),0],20)
   return new Promise((resolve,reject)=>{
     pending={head:Buffer.alloc(24),used:0,resolve,reject};exe.stdin.write(new Uint8Array(b))
   })
 }
 return {ready,frame,stop,get closed(){return closed}}
}