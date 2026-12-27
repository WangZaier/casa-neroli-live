// Small indexed templates and a tightly packed 64-byte instance stream. All
// positions are world metres, Z up. Each batch has a stable range for culling.
export function unpackField(data,main){
 const length=new DataView(data).getUint32(0,true)
 const h=JSON.parse(new TextDecoder().decode(new Uint8Array(data,4,length)))
 const table=new Float32Array(main.length+h.colors.length*16)
 if(h.first*16!==main.length||h.lights.length!==16*11*2*4*8+26*8+64*44*2)throw Error('场景材质或光源版本不匹配')
 table.set(main);table.set(h.colors.flat(),main.length)
 let offset=4+length
 const templates=h.templates.map(([nv,ni])=>{
   const v=new Uint8Array(data,offset,nv*36);offset+=v.byteLength
   const i=new Uint8Array(data,offset,ni*4);offset+=i.byteLength
   return {v,i,ni}
 })
 let next=0
 const groups=h.batches.map(([type,mesh,count,min,max,range])=>{
   const first=next;next+=count
   return {type,mesh,count,min,max,range,first}
 })
 const instances=new Uint8Array(data,offset)
 if(instances.byteLength!==next*64)throw Error('庭院实例数据长度有误')
 return {templates,groups,instances,table,lights:new Float32Array(h.lights)}
}
export const instanceFormat=[
 {arrayStride:36,attributes:[
   {shaderLocation:0,offset:0,format:'float32x4'},
   {shaderLocation:1,offset:16,format:'float32x3'},
   {shaderLocation:2,offset:28,format:'float32x2'}
 ]},
 {arrayStride:64,stepMode:'instance',attributes:[0,1,2,3].map(i=>({offset:16*i,shaderLocation:3+i,format:'float32x4'}))}
]

export const meadowWGSL=`
struct Element {
  @location(0) pos:vec4f, @location(1) normal:vec3f, @location(2) uv:vec2f,
  @location(3) root:vec4f, @location(4) rotation:vec4f,
  @location(5) day:vec4f, @location(6) bulb:vec4f,
}
fn fieldRotate(a:vec3f,t:vec4f)->vec3f{
  let axis=a.x*t.z-a.z*t.w;
  return vec3f(axis*t.x-a.y*t.y,axis*t.y+a.y*t.x,a.x*t.w+a.z*t.z);
}
fn shootPoint(v:Element)->vec3f{
  return v.root.xyz+fieldRotate(v.pos.xyz*v.root.w,v.rotation);
}
fn wind(p:vec3f,mid:u32,flex:f32)->vec3f{
  if(f.camera.w<.001||p.z<.04){return p;}
  let crown=mid==266u||mid==234u;
  let tall=(mid>=280u&&mid<=287u)||mid==302u||mid==303u||mid>=305u;
  let flower=(mid>=221u&&mid<=232u)||(mid>=66u&&mid<=89u);
  if(!(crown||tall||flower)|| (p.x> -6.7&&p.x<7.4&&p.y> -.97&&p.y<8.53)){return p;}
  let t=f.camera.z;
  let ph=dot(p,vec3f(.78,1.35,.86));
  let amp=select(.004,.018,crown||p.z>2.4);
  let waving=sin(ph+1.14*t)*.65+sin(t*2.39+ph*1.55)*.27+sin(t*3.51-p.x*3.8)*.08;
  return p+vec3f(.90,.55,.13)*amp*flex*waving*f.camera.w;
}
@vertex fn fieldSun(v:Element)->DepthResult{
  return DepthResult(glClip(f.lightVP*vec4f(shootPoint(v),1.)),v.uv,u32(v.pos.w));
}
@vertex fn fieldVertex(v:Element)->Surface{
  let mid=u32(v.pos.w);
  var s:Surface;
  let turf=(u32(surfaces[mid].config.x)&16384u)!=0u;
  var p=shootPoint(v);
  var flex=satur(length(v.pos.xyz));
  if(turf){
    // Fade one patch at its roots, anchoring the base of each blade even
    // while turning or hovering below normal walking height.
    let far=select(6.50,5.25,f.mode.z>.5);
    let height=1.-smoothstep(.64*far,far,length(v.root.xyz-f.eye.xyz));
    if(f.mode.z>.5){
      // Retain coverage in the smaller profile. Spread the tillers, not the
      // lawn boundaries or the daisy heads.
      p.x=v.root.x+(p.x-v.root.x)*1.35;
      p.y=v.root.y+(p.y-v.root.y)*1.35;
    }
    p.z=v.root.z+(p.z-v.root.z)*height;
    flex=satur(v.pos.z*v.pos.z)*height;
  }
  s.world=wind(p,mid,flex);
  s.pos=projectLens(s.world);
  s.mid=mid;
  s.normal=fieldRotate(v.normal,v.rotation);
  s.day=v.day;s.bulb=v.bulb;s.uv=v.uv;
  return s;
}
// A separate solid depth atlas keeps leaves from sending green light
// through masonry. The transmission plane multiplies light layer by layer.
@fragment fn sunSolid(a:DepthResult){
  let cfg=surfaces[a.mid].config;let fl=u32(cfg.x);
  if((fl&11u)!=0u){discard;}
  if((fl&4u)!=0u&&cfg.w>=0.){
    if(textureSampleLevel(tiles,linearRepeat,a.uv,i32(cfg.w),.7).a<.32){discard;}
  }
}
@fragment fn sunFilter(a:DepthResult)->@location(0) vec4f{
  let m=surfaces[a.mid];let fl=u32(m.config.x);
  if((fl&8u)==0u){discard;}
  var leaf=vec4f(m.base.xyz,1.);
  if(m.config.w>=0.){
    leaf=textureSampleLevel(tiles,linearRepeat,a.uv,i32(m.config.w),1.);
    if((fl&4u)!=0u&&leaf.w<.07){discard;}
  }
  let amount=select(1.,smoothstep(.07,.7,leaf.w),(fl&4u)!=0u);
  let tint=clamp(sqrt(max(leaf.rgb,vec3f(.001)))*vec3f(.61,.85,.37)+vec3f(.27,.29,.18),vec3f(.04),vec3f(.77));
  return vec4f(mix(vec3f(1.),tint,amount),1.);
}
`
