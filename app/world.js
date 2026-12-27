import {traverse,compose} from './rays.js'
import * as T from 'three'
const vs=`
// Two packed integer inputs keep the WebGL stride compact and the type native to the GPU.
attribute uvec3 storageA;
attribute uvec3 storageB;
vec4 unpackChannels(uint a){
  return vec4(a&255u,(a>>8u)&255u,(a>>16u)&255u,a>>24u)*(1./255.);
}
uniform mat4 lightMatrix;
varying vec3 worldPoint,geometryN;
varying vec2 st;
varying vec4 sunUV,dayTerm,lampTerm;
flat out int materialId;
void main(){
 ivec3 quantized=ivec3(int(storageA.x<<16u)>>16,int(storageA.x)>>16,int(storageA.y<<16u)>>16);
 worldPoint=(modelMatrix*vec4(vec3(quantized),1.)).xyz;
 geometryN=unpackChannels(storageA.z).xyz*2.-1.;
 materialId=int(storageA.y>>16u);
 dayTerm=pow(unpackChannels(storageB.y),vec4(2.222222))*vec4(2.40964,2.40964,2.40964,1.);
 lampTerm=pow(unpackChannels(storageB.z),vec4(2.222222))*vec4(1.81818,1.81818,1.81818,1.);
 st=unpackHalf2x16(storageB.x);
 gl_Position=projectionMatrix*viewMatrix*vec4(worldPoint,1.);
 sunUV=lightMatrix*vec4(worldPoint,1.);
}
`
const common=`
precision highp sampler2DArray;
varying vec3 worldPoint,geometryN;
varying vec2 st;
varying vec4 sunUV,dayTerm,lampTerm;
flat in int materialId;
uniform sampler2DArray blocks;
uniform sampler2DArray bumps;
uniform sampler2D lut;
uniform sampler2D environmentMap;
uniform sampler2D shadowMapTex;
uniform vec3 sunDir,solar;
uniform float exposureScale,lightsOn,samplePhase;
uniform bool depthOnly;
vec3 film(vec3 x){
 x*=exposureScale;
 vec3 q=mat3(.842479,.042328,.042375,.078434,.878469,.078434,.079223,.079166,.879142)*x;
 q=clamp((log2(max(q,vec3(1.e-7)))+12.47393)/16.5,0.,1.);
 vec3 t=q*q;
 vec3 a=15.5*t*t*t-40.14*t*t*q+31.96*t*t-6.868*t*q+.4298*t+.1191*q-.00232;
 a=clamp((a-.49)*1.135+.49,0.,1.);
 a=mat3(1.196879,-.052896,-.052969,-.09802,1.1519,-.09804,-.099029,-.09896,1.15107)*a;
 return clamp(mix(vec3(dot(a,vec3(.213,.715,.072))),a,1.058),0.,1.);
}
vec3 sky(vec3 d){
  vec2 uv=vec2(.5-(atan(d.y,d.x)+.31)*.159154943,acos(clamp(d.z,-1.,1.))*.318309886);
  float l=clamp(dot(sunDir,d),0.,1.);
  float glow=.285*pow(l,128.)+.87*pow(l,2260.)+15.*smoothstep(.999978,.999993,l);
  return textureLod(environmentMap,uv,0.).rgb+solar*glow;
}
`

// For MSAA visibility: discard alpha-tested holes before resolving the depth buffer.
// The tracing passes are deliberately independent of the indexed geometry pass.
const depthShader=common+`
  void main(){
    vec4 cfg=texelFetch(lut,ivec2(3,materialId),0);
    int flags=int(cfg.x+.5);
    if((flags&3)!=0) discard;
    if((flags&4)!=0&&cfg.w>=0.){
     if(textureLod(blocks,vec3(st,cfg.w),.65).a<((flags&512)!=0?.32:.36))discard;
    }
    gl_FragColor=vec4(1.);
  }
`
const fs=common+`
layout(location=1) out highp vec4 surface;
layout(location=2) out highp vec4 reflectance;
#define qsun solar
float sunAt(vec2 uv,float z,float radius){
 // Four depth comparisons with bilinear PCF (manual to keep contact sharp).
 vec2 size=vec2(textureSize(shadowMapTex,0));
 vec2 p=uv*size-.5;
 ivec2 k=ivec2(floor(p));vec2 t=fract(p);
 vec4 z4=vec4(texelFetch(shadowMapTex,k,0).x,
             texelFetch(shadowMapTex,k+ivec2(1,0),0).x,
             texelFetch(shadowMapTex,k+ivec2(0,1),0).x,
             texelFetch(shadowMapTex,k+ivec2(1,1),0).x);
 vec4 shadow=step(vec4(z),z4);
 return mix(mix(shadow.x,shadow.y,t.x),mix(shadow.z,shadow.w,t.x),t.y);
}
float occlusion(vec3 n,float nl,bool indoors){
 vec3 suv=.5+.5*sunUV.xyz/sunUV.w;
 if(any(lessThan(suv.xy,vec2(.006)))||any(greaterThan(suv.xy,vec2(.994))))return -1.;
 float depth=suv.z-.000041-.000113*(1.-abs(dot(sunDir,n)));
 if(nl<=.0001)return 0.;
 if((!indoors&&samplePhase<0.)||samplePhase< -1.5)return sunAt(suv.xy,depth,0.);
 float distanceToBlocker=0.,blocksCount=0.;
 vec2 texel=1./vec2(textureSize(shadowMapTex,0));
 for(int i=0;i<5;i++){
   float a=float(i)*2.39996;
   float v=textureLod(shadowMapTex,suv.xy+vec2(cos(a),sin(a))*texel*float(i)*1.23,0.).x;
   if(depth-v>.00028){distanceToBlocker+=depth-v;blocksCount++;}
 }
 float r=clamp(.93+distanceToBlocker*72./max(blocksCount,1.),.93,6.25);
 float sum=0.;
 int taps=samplePhase<0.?6:indoors?16:10;
 for(int k=0;k<16;k++){
   if(k>=taps)break;
   float a=float(k)*2.39996+samplePhase*1.917;
   vec2 t=vec2(cos(a),sin(a))*sqrt((float(k)+.4)/float(taps));
   sum+=sunAt(suv.xy+t*texel*r,depth-.000024*r,r);
 }
 return sum/float(taps);
}
vec3 bumpNormal(vec3 n,vec2 normalSample){
 vec3 e=dFdx(worldPoint),f=dFdy(worldPoint);vec2 s=dFdx(st),t=dFdy(st);
 float det=s.x*t.y-s.y*t.x;
 if(abs(det)<1e-15)return n;
 vec3 dir=normalize((e*t.y-f*s.y)*sign(det));
 vec3 b=normalize((f*s.x-e*t.x)*sign(det));
 return normalize(n*sqrt(max(.08,1.-dot(normalSample,normalSample)))+.75*(dir*normalSample.x+b*normalSample.y));
}

void main(){
  vec4 base=texelFetch(lut,ivec2(0,materialId),0);
  vec4 lamp=texelFetch(lut,ivec2(1,materialId),0);
  vec4 layer=texelFetch(lut,ivec2(2,materialId),0);
  vec4 cfg=texelFetch(lut,ivec2(3,materialId),0);
  int flags=int(cfg.x+.5);
  bool leaf=(flags&8)!=0, curtain=(flags&2)!=0, glass=(flags&1)!=0;
  vec4 tile=vec4(base.rgb,1.);
  vec4 det=vec4(.5,.5,base.w,lamp.w);
  vec2 dx=dFdx(st),dy=dFdy(st);
  if(cfg.w>=0.){
    tile=textureGrad(blocks,vec3(st,cfg.w),dx*.79,dy*.79);
    if((flags&4)!=0){
      float cut=(flags&512)!=0?.305:.36;
      if(materialId==266){
        float rank=fract(dot(floor(gl_FragCoord.xy),vec2(.06711056,.00583715)));
        cut=samplePhase<0.?.33:.09+.79*fract(52.982*rank+samplePhase*.618034);
      }
      if(tile.w<cut)discard;
    }
    det=textureGrad(bumps,vec3(st,cfg.w),dx,dy);
  }
  if(materialId==56){
    tile.rgb=tile.rgb*1.52+vec3(.018,.0118,.0071);
    det.z=clamp(det.z*1.38+.148,.36,.56);
  }
  vec3 wo=normalize(cameraPosition-worldPoint);
  vec3 n=normalize(geometryN);if(dot(n,wo)<0.)n=-n;
  vec3 geo=n;
  n=bumpNormal(n,det.xy*2.-1.);
  float nv=clamp(dot(n,wo),0.,1.);
  surface=vec4(0.);reflectance=vec4(0.);
  if(glass){
    bool win=(flags&64)!=0;
    vec3 reflection=sky(reflect(-wo,n));
    float fr=.016+.80*pow(1.-nv,5.);
    vec3 tint=(win?vec3(.045,.044,.039):tile.rgb*.2)+min(reflection,vec3(.6))*(win?.09:.36);
    gl_FragColor=vec4(tint,clamp(fr+(win?.005:.066)+.35*det.z,.018,.45));return;
  }
  float ao=lampTerm.w;
  bool interior=worldPoint.x> -6.74&&worldPoint.x<7.42&&worldPoint.y>-.98&&worldPoint.y<8.7&&worldPoint.z>.32&&worldPoint.z<7.3;
  vec3 d=dayTerm.rgb+lampTerm.rgb*lightsOn*.9;
  vec3 fill=(interior?vec3(.0085,.0079,.0076):vec3(.087,.100,.125))*(.23+ao*.77);
  if(leaf)fill=vec3(.068,.074,.060)*(.78+.88*ao);
  if((flags&512)!=0)fill=vec3(.143,.174,.162)*(.75+.57*ao);
  if(worldPoint.z<.17&&materialId==213)tile.rgb*=vec3(.83,1.015,.87);
  if((materialId==29||materialId==30)&&worldPoint.x<-.89&&worldPoint.x> -1.18&&worldPoint.y<.22&&worldPoint.y> -1.42&&worldPoint.z>.48&&worldPoint.z<3.4)tile.rgb*=vec3(.37,.32,.3);
  if(materialId==262||materialId==263)fill+=vec3(.052,.058,.074);
  if((flags&16)!=0){d=(d*.72+vec3(.099,.087,.075))*min(1.13,.43+ao);fill=vec3(0.);}
  d+=fill;
  if((materialId>=206&&materialId<=212||materialId==263)&&worldPoint.z<.055&&worldPoint.z>-.17&&worldPoint.y< -9.55){
    d=mix(d,vec3(.274,.306,.344)*(.40+.60*ao),.20);
  }
  if(materialId==54){
    float backlight=.68+.32*abs(dot(geo,vec3(.51,.79,.22)));
    d=min(d,vec3(.51,.465,.41))*.66+vec3(.114,.104,.086)*backlight*(.6+ao*.61);
  }
  float nl=dot(n,sunDir);
  nl=leaf?.14+.75*abs(nl):max(nl,0.);
  float vl=occlusion(geo,nl,interior||curtain);
  float blendSun=1.-smoothstep(.88,.986,max(abs(sunUV.x),abs(sunUV.y)));
  float beam=vl<0.?dayTerm.w:mix(dayTerm.w,vl*nl,blendSun*(leaf?.69:.996));
  if(curtain){
    float fold=clamp(abs(dot(geo,vec3(.31,.86,.2))),0.,1.);
    float curtainOpacity=clamp(.35+layer.x*.34+.26*pow(1.-nv,1.7),.28,.72);
    vec3 cloth=tile.rgb*(.20*d+vec3(.235,.222,.205)*(.59+.53*fold)+qsun*(.145*beam+.20*dayTerm.w));
    gl_FragColor=vec4(cloth,curtainOpacity);return;
  }
  vec3 key=qsun*beam*((materialId==54)?.35:1.);
  // Low grazing reflectance on the single-sided foliage scans.
  vec3 f0=mix(vec3(.04+.019*layer.w),tile.rgb,det.w);
  vec3 fresnel=f0+(1.-f0)*pow(1.-nv,5.);
  if(leaf)fresnel=vec3(.021)+fresnel*.046;
  if((flags&32)!=0)fresnel*=.47;
  float rough=max(.035,det.z);
  vec3 weight=fresnel*(1.-.91*rough*rough);
  if(leaf)weight*=.21;
  if(materialId==144)weight*=.60;
  vec3 diff=tile.rgb*(d+key)*(1.-det.w)*(1.-fresnel*.52);
  vec3 color=diff+d*layer.z*pow(1.-nv,2.)*.40;
  if(vl>0.&&nl>0.&&nv>0.&&!leaf){
    vec3 halfVec=normalize(sunDir+wo);
    float nh=max(dot(n,halfVec),0.),vh=clamp(dot(sunDir,halfVec),0.,1.);
    float a=pow(max(.145,rough),4.);
    float k=pow(rough+1.,2.)*.125;
    float gg=.25*nl/((nv*(1.-k)+k)*(nl*(1.-k)+k));
    vec3 reflectK=(f0+(1.-f0)*pow(1.-vh,5.))*(a*gg/pow(nh*nh*(a-1.)+1.,2.));
    color+=qsun*vl*min(reflectK,vec3((flags&32)!=0?.05:3.2))*((flags&32)!=0?.17:1.);
  }
  if((flags&16)!=0&&worldPoint.z<3.37&&worldPoint.z>1.89&&worldPoint.y>4.7&&worldPoint.y<6.28&&worldPoint.x>3.3&&worldPoint.x<4.56)color+=tile.rgb*vec3(.50,.29,.12)*lightsOn;
  if((flags&512)!=0){
    color*=.81+.21*clamp(geo.z*.5+.5,0.,1.);
    color+=tile.rgb*qsun*(.024+.27*pow(max(0.,dot(-wo,sunDir)),3.))*beam;
  }
  if(det.w>.55&&(flags&128)==0)weight*=.80;
  float traceAmount=((leaf||(flags&32)!=0)?0.:(det.w>.3||layer.w>.16?1.:1.-smoothstep(.39,.56,rough)));
  color+=weight*d*(1.-traceAmount);
  color+=lamp.rgb*lightsOn;
  if(det.w>.3&&(flags&128)==0){
    vec3 ref=reflect(-wo,n);
    vec3 gradients=mix(vec3(.04,.024,.012),vec3(.22,.18,.135),ref.z*.5+.5);
    color+=weight*(d*.17+.10*gradients+.12*lampTerm.rgb*lightsOn);
  }
  float distanceToEye=length(cameraPosition-worldPoint);
  if(!interior&&distanceToEye>16.){
    color=mix(color,vec3(.52,.68,.91),1.-exp(-.00143*(distanceToEye-16.)));
  }
  gl_FragColor=vec4(max(color,vec3(0.)),1.);
  surface=vec4(n,distanceToEye);
  reflectance=vec4(weight*traceAmount,rough);
}
`

import {readScene,meshReader} from './scene-data.js'
const get=path=>readScene(path)
function arrayTex(data,n,layers,color){
 const t=new T.DataArrayTexture(new Uint8Array(data),n,n,layers)
 t.anisotropy=color?2:1;t.wrapS=t.wrapT=T.RepeatWrapping;t.magFilter=T.LinearFilter;t.minFilter=T.LinearMipmapLinearFilter;t.generateMipmaps=true
 if(color)t.colorSpace=T.SRGBColorSpace
 t.needsUpdate=true
 return t
}

function uintMap(buffer){
  const data=new Uint32Array(buffer)
  const w=4096
  if(data.length%(4*w))throw Error('反射网格损坏')
  const texture=new T.DataTexture(data,w,data.length/(4*w),T.RGBAIntegerFormat,T.UnsignedIntType)
  texture.internalFormat='RGBA32UI';texture.needsUpdate=true
  return texture
}
const primary=common.slice(0,common.indexOf('varying'))+common.slice(common.indexOf('uniform sampler2DArray'),common.length)
const fullVertex=`
varying vec2 uv0;
void main(){uv0=uv;gl_Position=vec4(position.xy,0.,1.);}`
function screenPass(U,frag){
  const scene=new T.Scene()
  const mat=new T.ShaderMaterial({vertexShader:fullVertex,fragmentShader:primary+frag,uniforms:U,depthTest:false,depthWrite:false,toneMapped:false})
  const o=new T.Mesh(new T.PlaneGeometry(2,2),mat)
  o.frustumCulled=false;scene.add(o)
  return scene
}
// Compact and reorder distant vertices by first use. The local render index
// references a separate vertex buffer. Changing distance never re-uploads it.
function makeGeometry(d,raw,low,source){
 const n=d.n
 const geo=new T.BufferGeometry()
 if(source){
   // Share all attributes, even for UV seams and the two sides of fabric.
   geo.setAttribute('storageA',source.getAttribute('storageA'))
   geo.setAttribute('storageB',source.getAttribute('storageB'))
 }else{
   const src=new Uint32Array(raw),dst=new Uint32Array(n*6)
   for(let i=0;i<n;i++){
     const at=i*6
     dst[at]=src[2*i];dst[at+1]=src[2*i+1]
     dst[at+2]=src[2*n+i];dst[at+3]=src[3*n+i]
     dst[at+4]=src[4*n+2*i];dst[at+5]=src[4*n+2*i+1]
   }
   const stream=new T.InterleavedBuffer(dst,6)
   geo.setAttribute('storageA',new T.InterleavedBufferAttribute(stream,3,0))
   geo.setAttribute('storageB',new T.InterleavedBufferAttribute(stream,3,3))
 }
 const idx=low||new Uint32Array(raw,n*24,d.i)
 const indices=n<65535?new Uint16Array(idx):new Uint32Array(idx)
 geo.setIndex(new T.BufferAttribute(indices,1))
 geo.boundingBox=new T.Box3(new T.Vector3(...d.min),new T.Vector3(...d.max))
 geo.boundingSphere=geo.boundingBox.getBoundingSphere(new T.Sphere())
 geo.boundingSphere.center.sub(new T.Vector3(...d.center)).multiplyScalar(1/d.scale)
 geo.boundingSphere.radius/=d.scale
 return geo
}
export async function loadWorld(gl,progress,phone=false){
 const prefix=phone?'p-':''
 const manifest=await get(prefix+'index.json')
 if(!gl.extensions.has('EXT_color_buffer_float'))throw Error('此设备不支持浮点光照贴图')
 const scene=new T.Scene()
 const motion=phone?null:get('motion.z').then(buffer=>{
   const counts=new Uint32Array(buffer,0,manifest.mesh.length)
   let offset=counts.byteLength
   for(let i=0;i<counts.length;i++){
     const d=manifest.mesh[i]
     if(counts[i]&&counts[i]<d.i){
       d.reduced=new Uint32Array(buffer,offset,counts[i])
     }
     offset+=4*counts[i]
   }
   if(offset!==buffer.byteLength)for(const d of manifest.mesh)d.reduced=null
 }).catch(()=>{for(const d of manifest.mesh)d.reduced=null})
 const [a,b,m,s,tree,reflect]=await Promise.all([phone?'p-base.z':'base.bin',phone?'p-detail.z':'detail.bin','mat.bin','env.bin',prefix+'tree.z',prefix+'reflect.z'].map(get))
 await motion
 const meta=await get(prefix+'tree.json')
 const bounds=uintMap(tree),tri=uintMap(reflect)
 const albedo=arrayTex(a,phone?256:512,manifest.layers,true)
 const detail=arrayTex(b,phone?128:256,manifest.layers,false)
 const lut=new T.DataTexture(new Float32Array(m),4,manifest.materials,T.RGBAFormat,T.FloatType);lut.needsUpdate=true
 const sky=new T.DataTexture(new Uint16Array(s),1024,512,T.RGBAFormat,T.HalfFloatType)
 sky.wrapS=T.RepeatWrapping;sky.minFilter=sky.magFilter=T.LinearFilter;sky.needsUpdate=true
 progress(.27,'正在读取楼层')
 const sun=new T.Vector3(...manifest.sun.axis).normalize()
 // Align the sun map with the street to cover both pavements without
 // surrendering texels to the corners of a rotated neighbourhood.
 const light=new T.OrthographicCamera(-22,22,22,-22,.2,92)
 const at=new T.Vector3(0,-2.4,2.35)
 light.up.set(0,1,0);light.position.copy(at).addScaledVector(sun,43);light.lookAt(at);light.updateMatrixWorld()
 const lightMatrix=new T.Matrix4().multiplyMatrices(light.projectionMatrix,light.matrixWorldInverse)
 const size=Math.min(phone?2560:6144,gl.capabilities.maxTextureSize)
 const target=new T.WebGLRenderTarget(size,size,{format:T.RedFormat,depthTexture:new T.DepthTexture(size,size,T.UnsignedIntType),generateMipmaps:false})
 const U={blocks:{value:albedo},bumps:{value:detail},lut:{value:lut},environmentMap:{value:sky},lightMatrix:{value:lightMatrix},sunDir:{value:sun},solar:{value:new T.Vector3(...manifest.sun.radiance)},
  exposureScale:{value:3},lightsOn:{value:1},depthOnly:{value:false},shadowMapTex:{value:null}}
 function shade(clear){return new T.ShaderMaterial({vertexShader:vs,fragmentShader:fs,uniforms:U,side:T.DoubleSide,transparent:clear,depthWrite:!clear,toneMapped:false})}
 const depthMaterial=new T.ShaderMaterial({vertexShader:vs,fragmentShader:depthShader,uniforms:U,side:T.DoubleSide,toneMapped:false})
 const solid=shade(false),transparent=shade(true)
 transparent.forceSinglePass=true
 let done=0
 const tasks=manifest.mesh.slice(),readMesh=meshReader(manifest)
 const fetchBlock=async()=>{
   while(tasks.length){
    const d=tasks.shift()
    const block=await readMesh(d)
    if(block.byteLength!==d.n*24+d.i*4)throw Error('三角面数据不完整')
    const geo=makeGeometry(d,block,null)
    const o=new T.Mesh(geo,d.clear?transparent:solid);o.name=d.g
    // Keep the number, metal lettering, garden gates and door lanterns intact.
    const protect=/^(out-41|lamps|shell35)/.test(d.g)
    o.userData.fine=geo
    o.userData.reduced=!protect&&!d.clear&&d.reduced?makeGeometry(d,block,d.reduced,geo):null
    d.reduced=null
    o.userData.radius=d.g.startsWith('out-45')?8:d.g.startsWith('out-4')?2.55:d.g.startsWith('shell')?4.25:d.g==='street-furniture'||d.g==='street-light'?12.:d.g==='street-canopy'?7.8:d.g.startsWith('street')?5.3:3.6
    o.matrixAutoUpdate=false
    o.matrix.makeScale(d.scale,d.scale,d.scale).setPosition(...d.center)
    scene.add(o)
    progress(.29+.60*(++done)/manifest.mesh.length,'正在载入三维模型')
   }
 }
 await Promise.all(Array.from({length:5},fetchBlock))
 progress(.91,'正在计算日照')

 let shadowDone=false
 function depth(){
    const current=gl.getRenderTarget()
    U.shadowMapTex.value=null;U.depthOnly.value=true
    for(const mesh of scene.children)if(mesh.name){mesh.visible=true;mesh.geometry=mesh.userData.fine}
    scene.overrideMaterial=depthMaterial
    gl.setRenderTarget(target);gl.clear();gl.render(scene,light)
    gl.setRenderTarget(current);scene.overrideMaterial=null
    U.depthOnly.value=false;U.shadowMapTex.value=target.depthTexture
    shadowDone=true
 }
 depth()
 // Warm the small buffers once for the first walk.
 function warmUp(){
   const miniature=new T.WebGLRenderTarget(2,2,{format:T.RedFormat})
   const current=gl.getRenderTarget()
   for(const obj of scene.children){
     obj.visible=!!obj.userData.reduced
     if(obj.visible)obj.geometry=obj.userData.reduced
   }
   U.shadowMapTex.value=null
   scene.overrideMaterial=depthMaterial
   gl.setRenderTarget(miniature);gl.render(scene,light);gl.setRenderTarget(current)
   U.shadowMapTex.value=target.depthTexture;scene.overrideMaterial=null;miniature.dispose()
   for(const obj of scene.children){obj.geometry=obj.userData.fine;obj.visible=true}
 }
 warmUp()
 const bg=new T.Mesh(new T.SphereGeometry(118,32,16),new T.ShaderMaterial({
  uniforms:U,side:T.BackSide,depthWrite:false,
  vertexShader:`varying vec3 rd;void main(){rd=position;gl_Position=projectionMatrix*viewMatrix*vec4(position+cameraPosition,1.);}`,
  fragmentShader:primary+`varying vec3 rd;
  layout(location=1) out highp vec4 surface;
  layout(location=2) out highp vec4 reflectance;
  void main(){gl_FragColor=vec4(sky(normalize(rd)),1.);surface=vec4(0.);reflectance=vec4(0.);}`}))
 bg.renderOrder=-9;bg.frustumCulled=false;scene.add(bg)
 const base=new T.WebGLRenderTarget(2,2,{
   type:T.HalfFloatType,count:3,minFilter:T.NearestFilter,magFilter:T.NearestFilter,
   samples:0,depthBuffer:true,
   generateMipmaps:false,resolveDepthBuffer:false
 })
 const irradiance=()=>new T.WebGLRenderTarget(2,2,{type:T.HalfFloatType,depthBuffer:false,generateMipmaps:false})
 const swift=irradiance(),moving=irradiance(),passA=irradiance(),passB=irradiance(),postCam=new T.OrthographicCamera(-1,1,1,-1,0,3)
 Object.assign(U,{
    boundsTree:{value:bounds},triangles:{value:tri},nodeCount:{value:meta.nodes},
    albedoMap:{value:base.textures[0]},surfaceMap:{value:base.textures[1]},weightMap:{value:base.textures[2]},
    rayFrame:{value:new T.Matrix3()},eyePosition:{value:new T.Vector3()},
    imageSize:{value:new T.Vector2()},viewSpread:{value:1},iteration:{value:0},
    traveling:{value:false},lastSample:{value:null},secondary:{value:null},accumulation:{value:1}
 })
 const historyA=irradiance(),historyB=irradiance()
 Object.assign(U,{lastColor:{value:null},sumColor:{value:null},samplePhase:{value:0}})
 const display=screenPass(U,`uniform sampler2D sumColor;varying vec2 uv0;
   void main(){gl_FragColor=vec4(texture(sumColor,uv0).rgb,1.);}`)
 const traceScene=screenPass(U,traverse),finish=screenPass(U,compose)
 const visibleSpace=new T.Frustum(),clip=new T.Matrix4()
 let samples=0,previous=null,movingLast=false,history=null
 const restore=()=>{shadowDone=false;previous=null;samples=0}
 gl.domElement.addEventListener('webglcontextrestored',restore)
 function release(){
    gl.domElement.removeEventListener('webglcontextrestored',restore)
    const items=new Set([depthMaterial,solid,transparent,albedo,detail,sky,lut,bounds,tri,target,base,swift,moving,passA,passB,historyA,historyB])
    for(const layer of [scene,traceScene,finish,display]){
      for(const mesh of layer.children){
        items.add(mesh.geometry);items.add(mesh.material)
        if(mesh.userData.fine)items.add(mesh.userData.fine)
        if(mesh.userData.reduced)items.add(mesh.userData.reduced)
      }
      layer.clear()
    }
    for(const item of items)item.dispose()
    gl.renderLists.dispose()
 }
 function show(){
    gl.setRenderTarget(null)
    gl.render(history?display:finish,postCam)
 }
 function invalidate(){
   const {x:w,y:h}=gl.getDrawingBufferSize(U.imageSize.value)
   base.setSize(w,h)
 }
 return {scene,show,release,triangles:meta.triangles,render(camera,v,travel,quality,redraw,limitCost){
    if(!shadowDone){bg.visible=false;depth();bg.visible=true;redraw=true}
    if(redraw||!previous||movingLast!==travel){invalidate();samples=0;history=null;previous=null}
    const taps=[4,10,16][quality]
    const steps=[5,20,48][quality]/taps
    const phase=Math.floor(samples/steps)
    if(!previous||travel||Math.floor((samples-1)/steps)!==phase){
      // Only hide furnishings completely behind an opaque floor slab. The stairwell and
      // all visible exterior surfaces remain live, and ray traversal always sees both storeys.
      const [east,north,height]=v.eye
      const inside=east>-6.20&&east<7.0&&north>.33&&north<8.08
      const awayFromStair=east>2||east< -1.83||north<3.61
      visibleSpace.setFromProjectionMatrix(clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse))
      for(const mesh of scene.children){
        if(mesh===bg)continue
        const b=mesh.geometry.boundingBox
        const inOtherStorey=inside&&awayFromStair&&((height<3.23&&mesh.name.startsWith("20-"))||(height>4.22&&height<6.96&&mesh.name.startsWith("10-")))
        if(inOtherStorey||!visibleSpace.intersectsBox(b)){mesh.visible=false;continue}
        mesh.visible=true
        const range=b.distanceToPoint(camera.position),lod=mesh.userData
        const keepRange=lod.radius*(limitCost?.59:1)*[.6,1,1.39][quality]
        const useDetail=(!travel||!lod.reduced||range<keepRange)
        mesh.geometry=useDetail?lod.fine:lod.reduced
        mesh.renderOrder=mesh.material.transparent?0:Math.floor(range*2)
      }
      U.exposureScale.value=2**v.exposure;U.lightsOn.value=v.lamp
      U.eyePosition.value.fromArray(v.eye)
      const {forward:c,right:r,up:u}=v
      U.viewSpread.value=Math.hypot(...r)*2
      // Accumulate subpixel samples only while standing still. Keep the display size
      // stable while walking, avoiding a second, multisampled set of all three buffers.
      const jx=travel?0:(phase+.5)/taps-.5
      const jy=travel?0:((phase*(taps===16?7:3))%taps+.5)/taps-.5
      const d=c.map((p,k)=>p+r[k]*(jx*2/base.width)-u[k]*(jy*2/base.height))
      U.rayFrame.value.set(r[0],u[0],d[0],r[1],u[1],d[1],r[2],u[2],d[2])
      U.samplePhase.value=travel?(limitCost?-2:-1):phase
      if(!travel)camera.setViewOffset(base.width,base.height,jx,jy,base.width,base.height)
      gl.setRenderTarget(base);gl.render(scene,camera)
      if(!travel)camera.clearViewOffset()
    }
    const maxEdge=phone?(travel?[380,492,608]:[660,820,1030])[quality]:(travel?limitCost?[624,896,1192]:[768,1136,1568]:[1392,2112,2880])[quality]
    const sc=Math.min(1,maxEdge/Math.max(base.width,base.height))
    const result=travel?(limitCost?swift:moving):samples%2?passB:passA
    result.setSize(Math.round(base.width*sc),Math.round(base.height*sc))
    U.traveling.value=travel;U.iteration.value=samples
    U.lastSample.value=samples?previous.texture:null
    U.secondary.value=null
    gl.setRenderTarget(result)
    gl.render(traceScene,postCam)
    previous=result;movingLast=travel
    U.secondary.value=result.texture;U.accumulation.value=samples+1
    if(travel){history=null;samples=0;show();return 0}
    const buffer=samples%2?historyB:historyA
    buffer.setSize(base.width,base.height)
    U.sumColor.value=null;U.lastColor.value=history?history.texture:null
    gl.setRenderTarget(buffer);gl.render(finish,postCam)
    history=buffer;U.sumColor.value=history.texture;show()
    return ++samples
 }}
}
