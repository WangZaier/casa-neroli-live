import {frameBlock,layoutBlock,triangleBlock} from './daylight.js'
// A compute workgroup traces 8 by 8 camera hits. The stackless tree has a skip
// address on each inner node. Its content includes geometry outside the viewport.
// Meter linear radiance and the central depth entirely on the WebGPU device.
// The first camera sample is pinhole. Its focus stays fixed while integrating
// a stationary lens so the accumulated image cannot ghost as focus changes.
export const meterWGSL=frameBlock+`
@group(0) @binding(1) var lightTex:texture_2d<f32>;
@group(0) @binding(2) var hitTex:texture_2d<f32>;
@group(0) @binding(3) var<storage,read_write> state:vec4f;
var<workgroup> sums:array<vec4f,256>;
@compute @workgroup_size(16,16)
fn meter(@builtin(local_invocation_id) position:vec3u, @builtin(local_invocation_index) idx:u32){
 let q=(vec2f(position.xy)+.5)/16.;
 let xy=vec2i(q*f.extent.xy);
 let g=textureLoad(hitTex,xy,0);
 let light=textureLoad(lightTex,xy,0).rgb*f.options.x*exp2(-f.optical.x);
 let ev=log2(clamp(dot(light,vec3f(.2126,.7152,.0722)),.018,1.78));
 let delta=q-vec2f(.5);
 let weight=(1.-dot(delta,delta)*1.28)*select(.21,1.,g.w>.01);
 let center=textureLoad(hitTex,vec2i((.5+delta*vec2f(.112,.13))*f.extent.xy),0).w;
 let depthWeight=select(0.,exp(-8.*dot(delta,delta)),center>.07);
 sums[idx]=vec4f(ev*weight,weight,depthWeight/clamp(center,.16,32.),depthWeight);
 workgroupBarrier();
 for(var stride=128u;stride>0u;stride>>=1u){
   if(idx<stride){sums[idx]+=sums[idx+stride];}
   workgroupBarrier();
 }
 if(idx==0u){
   let sum=sums[0];
   let goal=clamp((-2.36-sum.x/max(sum.y,.01))*.31,-.35,.39);
   let computed=clamp(sum.w/max(sum.z,.002),.21,26.);
   let focus=select(select(12.,computed,sum.w>1.),f.optical.z,f.optical.z>.02);
   let instant=f.optical.y>.5||state.z<.01||f.camera.w<.5;
   let rate=select(1.-exp(-f.camera.x*select(2.91,4.0,goal<state.x)),1.,instant);
   let speed=select(1.-exp(-f.camera.x*7.4),1.,instant||f.mode.x<.5);
   let fd=select(state.y,mix(state.y,focus,speed),f.options.z<.5||instant);
   state=vec4f(mix(state.x,goal,rate),fd,1.,goal);
 }
}
`

export const reflectionShader=frameBlock+layoutBlock+`
@group(0) @binding(6) var<storage,read> boxes:array<vec4u>;
@group(0) @binding(7) var<storage,read> facetsA:array<vec4u>;
@group(0) @binding(8) var<storage,read> facetsB:array<vec4u>;
@group(0) @binding(9) var pointMap:texture_2d<f32>;
@group(0) @binding(10) var weightMap:texture_2d<f32>;
@group(0) @binding(11) var lastSpec:texture_2d<f32>;
@group(0) @binding(12) var nextSpec:texture_storage_2d<rgba16float,write>;

@group(0) @binding(13) var diffuseMap:texture_2d<f32>;
@group(0) @binding(14) var primaryMap:texture_2d<f32>;
const metric=vec3f(40.,45.,16.)/65535.;
const origin=vec3f(-20.,-25.,-2.);
const tau=6.28318530718;
fn facet(i:u32)->vec4u{
 if(i<f.limits.y){return facetsA[i];}
 return facetsB[i-f.limits.y];
}
fn noise(p:vec2f)->f32{
  var a=fract(p.xyx*vec3f(.1031,.1030,.0973));
  a+=vec3f(dot(a,a.yzx+vec3f(33.33)));
  return fract((a.x+a.y)*a.z);
}
fn unpackLight(v:u32)->vec3f{
 return 5.*pow(unpack4x8unorm(v).xyz,vec3f(2.222222));
}
fn posOf(a:u32,z:u32)->vec3f{
 return vec3f(f32(a&65535u),f32(a>>16u),f32(z))*metric+origin;
}
fn lightAt(t:u32,bary:vec3f)->vec3f{
  let m=facet(t+1u);let li=facet(t+2u);
  let uv=unpack2x16float(m.y)*bary.x+unpack2x16float(m.z)*bary.y+unpack2x16float(m.w)*bary.z;
  let mt=surfaces[(m.x>>16u)&32767u];
  let flags=u32(mt.config.x);
  var color=mt.base.rgb;
  if(mt.config.w>=0.){color=textureSampleLevel(tiles,linearRepeat,uv,i32(mt.config.w),select(1.65,.95,f.mode.z>.5)).rgb;}
  var d=unpackLight(li.x)*bary.x+unpackLight(li.y)*bary.y+unpackLight(li.z)*bary.z+unpackLight(li.w)*f.options.y;
  if((flags&2u)!=0u){d=.38*d+vec3f(.265,.25,.22);}
  if((flags&128u)!=0u){return vec3f(.11,.095,.08);}
  return max(vec3f(0.),color*(d*(1.-.55*mt.lamp.w)+vec3f(.095*mt.lamp.w))+mt.lamp.rgb*f.options.y);
}
struct Intersection{ index:u32, distance:f32, bary:vec3f }
fn traceHit(p:vec3f,rd:vec3f,farLimit:f32,maxTests:u32)->Intersection{
 let inv=vec3f(1.)/(select(sign(rd),vec3f(1.),abs(rd)<vec3f(1e-7))*max(vec3f(1e-7),abs(rd)));
 let stepSize=inv*metric;let os=(origin-p)*inv;
 var cursor=0u;var answer=Intersection(0xffffffffu,farLimit,vec3f(0.));
 for(var it=0u;it<maxTests;it++){
   if(cursor>=f.limits.x){break;}
   let box=boxes[cursor];
   let num=box.w>>24u;
   let next=box.w&0xffffffu;
   let bottom=vec3f(box.xyz&vec3u(65535u))*stepSize+os;
   let top=vec3f(box.xyz>>vec3u(16u))*stepSize+os;
   let lo=min(bottom,top);let hi=max(bottom,top);
   let d0=max(max(lo.x,lo.y),max(lo.z,.0035));
   let d1=min(min(hi.x,hi.y),min(hi.z,answer.distance));
   if(d0>d1+.001){cursor=select(cursor+1u,next,num==0u);continue;}
   cursor++;
   if(num==0u){continue;}
   for(var j=0u;j<num;j++){
      let root=(next+j)*3u;
      let t=facet(root);
      let more=facet(root+1u);
      let a=posOf(t.x,t.w&65535u);
      let e1=posOf(t.y,t.w>>16u)-a;
      let e2=posOf(t.z,more.x&65535u)-a;
      let h=cross(rd,e2);let det=dot(e1,h);
      if(abs(det)<1e-11){continue;}
      let k=1./det;let off=p-a;
      let v=dot(off,h)*k;
      if(v<0.||v>1.){continue;}
      let q=cross(off,e1);let w=dot(rd,q)*k;
      if(w<0.||w+v>1.){continue;}
      let d=dot(q,e2)*k;
      if(d<.006||d>answer.distance){continue;}
      let bary=vec3f(1.-v-w,v,w);
      if((more.x>>31u)!=0u){
        let mt=surfaces[(more.x>>16u)&32767u];
        let uv=unpack2x16float(more.y)*bary.x+unpack2x16float(more.z)*bary.y+unpack2x16float(more.w)*bary.z;
        if(mt.config.w>=0.&&textureSampleLevel(tiles,linearRepeat,uv,i32(mt.config.w),1.34).a<.32){continue;}
      }
      answer=Intersection(root,d,bary);
   }
 }
 return answer;
}
fn spread(r:vec3f,a:f32,e:f32,width:f32)->vec3f{
 let u=normalize(cross(r,select(vec3f(0,0,1),vec3f(0,1,0),abs(r.z)>.9)));
 let v=cross(r,u);let t=tau*a;
 return normalize(r+width*sqrt(e)*(cos(t)*u+sin(t)*v));
}
fn contact(p:vec3f,n:vec3f,depth:f32,r:f32,h:f32,at:vec2f)->f32{
 let radius=clamp(.27/(depth*f.mode.w),.01,.23);
 var occ=0.;
 let t=r*tau;var d=vec2f(cos(t),sin(t));
 let taps=select(16,8,f.mode.y>.5||f.mode.z>.5);
 for(var j=0;j<taps;j++){
    d=vec2f(-.737369*d.x-.67549*d.y,.67549*d.x-.737369*d.y);
    let k=(f32(j)+.6+.45*h)/f32(taps);
    let q=at+d*((k*k*.91+.09*k)*radius)*vec2f(1.,f.extent.x/f.extent.y);
    if(any(q<vec2f(0.))||any(q>=vec2f(1.))){continue;}
    let v=textureLoad(pointMap,vec2i(q*f.extent.xy),0);
    let delta=ray(q)*v.w-p;let d2=max(.000001,dot(delta,delta));
    let horizon=satur((dot(n,delta)-.0016-.00045*depth)*inverseSqrt(d2)-.06);
    occ+=horizon*(1.-smoothstep(.018,.084,d2));
 }
 return 1.-min(.51,occ*(1.57/f32(taps)));
}
@compute @workgroup_size(8,8,1)
fn illuminate(@builtin(global_invocation_id) entry:vec3u){
 let pos=vec2i(entry.xy);
 if(any(entry.xy>=vec2u(f.extent.zw))){return;}
 let uv=(vec2f(entry.xy)+vec2f(.5))/f.extent.zw;
 let xy=vec2i(uv*f.extent.xy);
 let g=textureLoad(pointMap,xy,0);
 if(g.w<.025||g.w>70.){textureStore(nextSpec,pos,vec4f(0,0,0,1));return;}
 let moving=f.mode.x>.5;let phone=f.mode.z>.5;
 let n=normalize(g.xyz);let rd=ray(uv);
 let p=rd*g.w;let mat=textureLoad(weightMap,xy,0);
 let iter=f.options.z;
 let a=fract(noise(vec2f(entry.xy))+iter*.75487766);
 let b=fract(noise(vec2f(entry.yx)+vec2f(52.5))+iter*.56984029);
 var ao=contact(p,n,g.w,a,b,uv);
 let energy=max(max(mat.x,mat.y),mat.z);
 var spec=vec3f(0.);
 let originAt=pupilEye()+p+n*.005;
 let inside=originAt.x> -6.6&&originAt.x<7.38&&originAt.y> -.92&&originAt.y<8.43&&originAt.z>.36&&originAt.z<7.3;
 let floorColor=select(vec3f(.24,.26,.285),vec3f(.138,.115,.09),inside);
 if(energy>.0024&&(!moving||energy>select(.032,.078,phone)||(mat.w<.31&&!phone))){
    let r=reflect(rd,n);
    let width=mat.a*mat.a*select(1.50,.34,moving);
    var d=spread(r,a,b,width);
    if(dot(d,n)<.01){d=normalize(d+n*(.018-dot(d,n)));}
    let mirror=energy>.42&&mat.w<.085;
    let testLimit=select(f.limits.z,select(1260u,580u,phone),mirror);
    let hit=traceHit(originAt,d,48.,testLimit);
    var radiance=vec3f(0.);
    if(hit.index!=0xffffffffu){radiance=lightAt(hit.index,hit.bary);}
    else{radiance=sky(d)*select(1.,.34,inside);}
    let bound=select(select(1.18,2.1,energy>.12),select(2.65,8.,mirror),mat.w<.12);
    spec=mat.xyz*mix(min(vec3f(bound),radiance),floorColor,select(.19,.49,moving)*smoothstep(.25,.50,mat.w));
 }else if(moving){spec=mat.xyz*floorColor;}
 // One cosine-weighted diffuse path into the local scene. The hit stores
 // sunlight, indirect and lamp terms separately. Blend into the irradiance
 // already present at vertices, replacing its low-frequency estimate within
 // reach of the hit. This avoids adding the same bounce twice.
 let coat=textureLoad(diffuseMap,xy,0);
 let primary=textureLoad(primaryMap,xy,0).rgb;
 let share=max(.0,coat.w);
 let matte=max(coat.r,max(coat.g,coat.b));
 let near=1.-smoothstep(5.,select(15.,8.,phone),g.w);
 if(!moving&&near>.002&&matte>.006&&share>.003&&(!phone||iter>1.)){
    let phi=tau*fract(b+.5123);
    let s=fract(a+.339);
    let tang=normalize(cross(n,select(vec3f(0,0,1),vec3f(0,1,0),abs(n.z)>.94)));
    let dr=n*sqrt(1.-s)+sqrt(s)*(tang*cos(phi)+cross(n,tang)*sin(phi));
    let maxD=select(select(1.64,2.1,inside),.7,phone);
    let hit=traceHit(originAt+dr*.004,dr,maxD,select(315u,149u,phone));
    if(hit.index!=0xffffffffu){
      let local=near*(1.-smoothstep(.18,maxD,hit.distance));
      let lux=lightAt(hit.index,hit.bary);
      let albedo=coat.rgb;
      let low=primary*share;
      let limit=vec3f(select(.128,.076,inside))+low*1.45;
      let incoming=min(albedo*lux,limit);
      let strength=select(.37,.50,inside)*select(1.,.54,phone);
      spec+=(incoming-low)*local*strength;
      let occluded=1.-smoothstep(.014,.31,hit.distance);
      ao*=1.-.26*occluded*near;
    }
 }
 // Refraction is limited to actual optical glass and bottles. Architectural
 // flat panes keep a parallel transmitted ray. The original scene is already
 // visible under the alpha-blended pass, so apply only the refractive delta.
 if(!moving&&coat.w<-.5&&coat.w> -1.5&&mat.w<.34&&g.w<9.){
    let rayIn=refract(rd,n,.673);
    let tRay=normalize(mix(rd,rayIn,.58));
    let transHit=traceHit(pupilEye()+p+tRay*.017,tRay,14.,select(540u,245u,phone));
    if(transHit.index!=0xffffffffu){
       let tint=pow(clamp(coat.rgb,vec3f(.012),vec3f(1.)),vec3f(.36));
       let transLight=lightAt(transHit.index,transHit.bary)*tint;
       spec+=(min(transLight,primary*2.+vec3f(.21))-primary)*.38*(1.-energy);
    }
    ao=mix(ao,1.,.82);
 }
 ao=mix(1.,ao,.40+.60*share);
 var sampleValue=vec4f(spec,ao);
 // Keep a short reconstruction history for secondary rays. The final
 // camera resolve already averages all frames. Averaging two full histories
 // would give noisy early hits disproportionate weight.
 if(iter>0.){sampleValue=mix(textureLoad(lastSpec,pos,0),sampleValue,1./min(4.,iter+1.));}
 textureStore(nextSpec,pos,sampleValue);
}
`

export const toneShader=frameBlock+triangleBlock+`
@group(0) @binding(1) var baseLit:texture_2d<f32>;
@group(0) @binding(2) var normalDepth:texture_2d<f32>;
@group(0) @binding(3) var weights:texture_2d<f32>;
@group(0) @binding(4) var bounce:texture_2d<f32>;
@group(0) @binding(5) var priorFrame:texture_2d<f32>;
@group(0) @binding(6) var bilinear:sampler;
@group(0) @binding(7) var glow:texture_2d<f32>;
fn film(x:vec3f)->vec3f{
 let ac=mat3x3f(vec3f(.842479,.042328,.042375),vec3f(.078434,.878469,.078434),vec3f(.079223,.079166,.879142))*(x*f.options.x*exp2(eyeMeter.x));
 let q=clamp((log2(max(ac,vec3f(1.e-7)))+vec3f(12.47393))/16.5,vec3f(0.),vec3f(1.));
 let t=q*q;
 var a=15.5*t*t*t-40.14*t*t*q+31.96*t*t-6.868*t*q+.4298*t+.1191*q-vec3f(.00232);
 a=clamp((a-vec3f(.49))*1.144+vec3f(.49),vec3f(0.),vec3f(1.));
 a=mat3x3f(vec3f(1.196879,-.052896,-.052969),vec3f(-.09802,1.1519,-.09804),vec3f(-.099029,-.09896,1.15107))*a;
 return clamp(mix(vec3f(dot(a,vec3f(.213,.715,.072))),a,1.015),vec3f(0.),vec3f(1.));
}
fn shaded(uv:vec2f,xy:vec2i)->vec3f{
 let g=textureLoad(normalDepth,xy,0);
 let direct=textureLoad(baseLit,xy,0).rgb;
 if(g.w<=.01){return direct;}
 let w=textureLoad(weights,xy,0);
 let center=textureSampleLevel(bounce,bilinear,uv,0.);
 let dx=vec2f(1.)/f.extent.zw;
 let factor=select(.74,1.,f.mode.x>.5);
 let rad=clamp(w.w*w.w*18.,.57,2.45);
 let radius=mix(max(rad,1.63),1.19,satur(f.options.z*.037));
 let n=normalize(g.xyz);
 var accum=center*1.43;
 var sum=1.43;
 let taps=select(13,6,f.mode.y>.5||f.mode.z>.5);
 for(var i=0;i<taps;i++){
   let a=f32(i)*2.39996;
   let pos=uv+vec2f(cos(a),sin(a))*dx*(.6+radius*sqrt(f32(i)/f32(taps)))*factor;
   let v=textureLoad(normalDepth,vec2i(pos*f.extent.xy),0);
   let c0=satur(dot(v.xyz,n));let d=abs(g.w-v.w);
   let l=satur(1.-d/(.016+.019*g.w));let weight=l*sq(sq(sq(sq(c0))));
   accum+=textureSampleLevel(bounce,bilinear,pos,0.)*weight;
   sum+=weight;
 }
 accum/=sum;
 let spec=mix(center.xyz,accum.xyz,smoothstep(.043,.244,w.w));
 let ao=clamp(accum.w,.49,1.);
 return max(direct*ao+spec*sqrt(ao),vec3f(.0));
}
@fragment fn combine(@builtin(position) p:vec4f)->@location(0) vec4f{
 let uv=p.xy/f.extent.xy;
 let xy=vec2i(p.xy);
 let veil=textureSampleLevel(glow,bilinear,uv,0.).rgb;
 let vignette=satur(dot(uv-.5,uv-.5));
 var color=film((shaded(uv,xy)+veil*.087)*(1.017-.175*vignette));
 let iter=f.options.z;
 let grain=fract(52.982*fract(dot(p.xy,vec2f(.06711056,.00583715))))-.5;
 if(iter>0.){color=mix(textureLoad(priorFrame,xy,0).rgb,color,1./(iter+1.));}
 return vec4f(clamp(color+vec3f(grain/255./(iter+1.)),vec3f(0.),vec3f(1.)),1.);
}
`
export const displayShader=frameBlock+triangleBlock+`
@group(0) @binding(1) var photo:texture_2d<f32>;
@group(0) @binding(2) var clampLinear:sampler;
fn intensity(c:vec3f)->f32{return dot(c,vec3f(.299,.587,.114));}
fn readColor(uv:vec2f)->vec3f{return textureSampleLevel(photo,clampLinear,uv,0.).rgb;}
@fragment fn display(@builtin(position) p:vec4f)->@location(0) vec4f{
 // When walking, blend only along high-contrast slanted edges (window mullions,
 // stair rails, stems). Still views are already supersampled; keep their grain.
 let px=vec2f(1.)/f.extent.xy;
 let uv=p.xy*px;let sampleColor=readColor(uv);
 var rgb=sampleColor;
 if(f.mode.x>.5){
   let a=intensity(readColor(uv+px*vec2f(-.68,-.68)));
   let b=intensity(readColor(uv+px*vec2f( .68,-.68)));
   let c=intensity(readColor(uv+px*vec2f(-.68, .68)));
   let d=intensity(readColor(uv+px*vec2f( .68, .68)));
   let dark=min(min(a,b),min(c,d));let light=max(max(a,b),max(c,d));
   let contrast=light-dark;
   if(contrast>max(.045,.115*light)){
     let grad=vec2f(c+d-a-b,a+c-b-d);
     let dir=grad/(max(abs(grad.x),abs(grad.y))+.012);
     let mid=.5*(readColor(uv-dir*px*.50)+readColor(uv+dir*px*.50));
     let wide=.5*mid+.25*(readColor(uv-dir*px*1.27)+readColor(uv+dir*px*1.27));
     let value=intensity(wide);
     rgb=mix(rgb,select(wide,mid,value<dark||value>light),.76);
   }
 }else if(f.mode.z<.5&&f.options.z>3.){
   let neighbors=(readColor(uv+vec2f(px.x,0))+readColor(uv-vec2f(px.x,0))+readColor(uv+vec2f(0,px.y))+readColor(uv-vec2f(0,px.y)))*.25;
   let q1=readColor(uv+px);
   let q2=readColor(uv-px);
   let q3=readColor(uv+px*vec2f(-1.,1.));
   let q4=readColor(uv+px*vec2f(1.,-1.));
   let edge=abs(intensity(q1)-intensity(q2))+abs(intensity(q3)-intensity(q4));
   let avg=neighbors*.64+(q1+q2+q3+q4)*.09;
   let impulse=abs(intensity(rgb)-intensity(avg));
   let isolation=smoothstep(.021,.135,impulse)*(1.-smoothstep(.025,.19,edge));
   let sharpen=clamp((rgb-avg)*.097,vec3f(-.012),vec3f(.012));
   rgb=mix(rgb+sharpen,avg,.67*isolation);
 }
 return vec4f(rgb,1.);
}
`

export const lensShader=triangleBlock+`
// Extract scene-referred lamp energy before tone mapping. This keeps the warm
// glow attached to luminous surfaces and leaves neutral walls and windows alone.
@group(0) @binding(0) var image:texture_2d<f32>;
@group(0) @binding(1) var lensSampler:sampler;
@fragment fn lampEnergy(@builtin(position) frag:vec4f)->@location(0) vec4f{
 var energy=vec3f(0.);
 let originPx=vec2i(frag.xy)*4;
 for(var y=0;y<4;y++){
   for(var x=0;x<4;x++){
     let c=textureLoad(image,originPx+vec2i(x,y),0).rgb;
     let luminance=dot(c,vec3f(.213,.715,.072));
     let fraction=clamp((luminance-2.85)/max(luminance,.1),0.,1.);
     energy+=min(c*fraction,vec3f(26.,19.,11.));
   }
 }
 return vec4f(energy/16.,1.);
}
fn blur(p:vec2f,dir:vec2f)->vec4f{
 let pixelScale=vec2f(textureDimensions(image));
 let uv=p/pixelScale;
 let stretch=clamp(max(pixelScale.x,pixelScale.y)/540.,.61,1.6);
 let stepUV=stretch*dir/pixelScale;
 var glow=textureSampleLevel(image,lensSampler,uv,0.).rgb*.151;
 for(var i=1;i<=7;i++){
   let off=stepUV*f32(i);
   let weight=.151*exp(-.069*f32(i*i));
   glow+=weight*(textureSampleLevel(image,lensSampler,uv+off,0.).rgb+textureSampleLevel(image,lensSampler,uv-off,0.).rgb);
 }
 return vec4f(glow,1.);
}
@fragment fn blurX(@builtin(position) p:vec4f)->@location(0) vec4f{return blur(p.xy,vec2f(1,0));}
@fragment fn blurY(@builtin(position) p:vec4f)->@location(0) vec4f{return blur(p.xy,vec2f(0,1));}
`
