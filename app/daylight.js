import {meadowWGSL} from './meadow.js'
import {finishWGSL} from './finishes.js'
// All color and light values stay scene-linear until the final display pass.
// Matrices come from the same Three.js camera in the original Z-up world.
export const frameBlock=`
struct Frame {
  vp : mat4x4f, lightVP : mat4x4f,
  eye : vec4f, right : vec4f, up : vec4f, forward : vec4f, sun : vec4f,
  extent : vec4f, // G-buffer (xy) and trace (zw)
  options : vec4f, // exposure, switched lights, sample number, quality phase
  mode : vec4f, // moving, reduced motion cost, phone, horizontal spread
  limits : vec4u, // escape BVH count, split point, iteration budget, image layers
  solar : vec4f, // incident power divided by pi
  camera : vec4f, // delta t, aperture, wind phase, motion enabled
  optical : vec4f, // exposure bias, reset, centre focus, reserved
  pupil : vec4f, // pre-scaled positional disc sample for the lens
}
@group(0) @binding(15) var<storage,read> eyeMeter:vec4f;
fn lensDelta()->vec2f{
 // Normal focal distances remain crisp. Open up only for close examination.
 let focus=max(.21,eyeMeter.y);
 let nearField=1.-smoothstep(.72,2.64,focus);
 // Stop down for macro work so neighbouring florets resolve as well.
 return f.pupil.xy*(.00032+mix(.00154,.0049,smoothstep(.35,.92,focus))*nearField)*f.camera.y;
}
fn pupilEye()->vec3f{
 let lens=lensDelta();
 return f.eye.xyz+f.right.xyz*lens.x+f.up.xyz*lens.y;
}
fn projectLens(p:vec3f)->vec4f{
 let clip=f.vp*vec4f(p,1.);
 let shift=lensDelta()*(clip.w/max(.21,eyeMeter.y)-1.);
 return glClip(vec4f(clip.xy+shift,clip.zw));
}
@group(0) @binding(0) var<uniform> f:Frame;
fn satur(x:f32)->f32{return clamp(x,0.0,1.0);}
fn sq(x:f32)->f32{return x*x;}
fn power5(x:f32)->f32{return x*x*x*x*x;}
fn ray(uv:vec2f)->vec3f{
  let delta=lensDelta()/max(.21,eyeMeter.y);
  return normalize(f.forward.xyz+f.right.xyz*(uv.x*2.-1.-delta.x)+f.up.xyz*(1.-uv.y*2.-delta.y));
}
fn glClip(v:vec4f)->vec4f{
  return vec4f(v.xy,(v.z+v.w)*.5,v.w);
}
`
export const layoutBlock=`
struct Material{
  base:vec4f, lamp:vec4f, layer:vec4f, config:vec4f
}
@group(0) @binding(1) var<storage, read> surfaces:array<Material>;
@group(0) @binding(2) var tiles:texture_2d_array<f32>;
@group(0) @binding(3) var tiled:sampler;
@group(0) @binding(4) var panorama:texture_2d<f32>;
@group(0) @binding(5) var linearRepeat:sampler;
fn sky(d:vec3f)->vec3f{
  let uv=vec2f(.5-(atan2(d.y,d.x)+.31)*.159154943,acos(clamp(d.z,-1.,1.))*.318309886);
  // Keep the visible solar disc and its forward-scattering halo aligned
  // with the very same source as the sun map, including in glass reflections.
  let l=clamp(dot(f.sun.xyz,d),0.,1.);
  let glow=.285*pow(l,128.)+.87*pow(l,2260.)+15.*smoothstep(.999978,.999993,l);
  return textureSampleLevel(panorama,linearRepeat,uv,0.).rgb+f.solar.xyz*glow;
}
`
export const triangleBlock=`
@vertex fn fullscreen(@builtin(vertex_index) v:u32)->@builtin(position) vec4f {
  return vec4f(f32(v&1u)*4.-1.,f32(v>>1u)*4.-1.,0.,1.);
}
`
export const mipShader=`
@group(0) @binding(0) var sourceTex:texture_2d_array<f32>;
@group(0) @binding(1) var nextTex:texture_storage_2d_array<rgba8unorm,write>;
override gamma:bool;
@compute @workgroup_size(8,8,1)
fn down(@builtin(global_invocation_id) id:vec3u){
 if(any(id.xy>=textureDimensions(nextTex))){return;}
 let k=i32(id.z);let p=vec2i(id.xy)*2;
 let linear=.25*(textureLoad(sourceTex,p,k,0)+textureLoad(sourceTex,p+vec2i(1,0),k,0)+textureLoad(sourceTex,p+vec2i(0,1),k,0)+textureLoad(sourceTex,p+vec2i(1,1),k,0));
 var value=linear;
 if(gamma){
   value=vec4f(select(linear.rgb*12.92,1.055*pow(linear.rgb,vec3f(1./2.4))-vec3f(.055),linear.rgb>vec3f(.0031308)),linear.a);
 }
 textureStore(nextTex,vec2i(id.xy),k,value);
}
`
export const surfaceShader=frameBlock+layoutBlock+triangleBlock+`
@group(0) @binding(6) var<storage,read> offsets:array<vec4f>;
@group(0) @binding(7) var relief:texture_2d_array<f32>;
@group(0) @binding(8) var highColor:texture_2d_array<f32>;
@group(0) @binding(9) var highRelief:texture_2d_array<f32>;
@group(0) @binding(10) var shadow:texture_depth_2d;
@group(0) @binding(11) var depthCheck:sampler_comparison;
struct Vertex{
 @location(0) pos:vec4i,
 @location(1) norm:vec4f,
 @location(2) uv:vec2f,
 @location(3) fromSun:vec4f,
 @location(4) fromLamp:vec4f,
 @builtin(instance_index) id:u32
}
struct Surface{
 @builtin(position) pos:vec4f,
 @location(0) world:vec3f, @location(1) normal:vec3f,
 @location(2) uv:vec2f, @location(3) day:vec4f, @location(4) bulb:vec4f,
 @location(5) @interpolate(flat) mid:u32
}
struct GBuffer{
 @location(0) color:vec4f,
 @location(1) surface:vec4f,
 @location(2) weight:vec4f,
 @location(3) diffuse:vec4f,
}
struct DepthResult{
 @builtin(position) pos:vec4f, @location(0) uv:vec2f, @location(1) @interpolate(flat) mid:u32
}
`+meadowWGSL+finishWGSL+`
@vertex fn sunVertex(a:Vertex)->DepthResult{
 let t=offsets[a.id];
 let p=vec3f(a.pos.xyz)*t.w+t.xyz;
 return DepthResult(glClip(f.lightVP*vec4f(p,1.)),a.uv,u32(a.pos.w));
}
@fragment fn sunDepth(a:DepthResult){
 let cfg=surfaces[a.mid].config;let flags=u32(cfg.x);
 if((flags&3u)!=0u){discard;}
 if((flags&4u)!=0u&&cfg.w>=0.){
   let v=textureSampleLevel(tiles,linearRepeat,a.uv,i32(cfg.w),.65).w;
   if(v<select(.36,.32,(flags&512u)!=0u)){discard;}
 }
}
@vertex fn solidVertex(a:Vertex)->Surface{
 let t=offsets[a.id];
 var s:Surface;
 let pos=vec3f(a.pos.xyz)*t.w+t.xyz;
 s.world=wind(pos,u32(a.pos.w),smoothstep(.048,.23,pos.z));
 s.pos=projectLens(s.world);
 s.normal=a.norm.xyz*2.-vec3f(1.);
 s.uv=a.uv;s.mid=u32(a.pos.w);
 s.day=pow(a.fromSun,vec4f(2.222222))*vec4f(2.40964,2.40964,2.40964,1.);
 s.bulb=pow(a.fromLamp,vec4f(2.222222))*vec4f(1.81818,1.81818,1.81818,1.);
 return s;
}
@fragment fn horizon(@builtin(position) p:vec4f)->GBuffer{
 return GBuffer(vec4f(sky(ray(p.xy/f.extent.xy)),1.),vec4f(0),vec4f(0),vec4f(0));
}
fn visibility(p:vec3f,n:vec3f,nl:f32,indoor:bool)->f32{
 let q=f.lightVP*vec4f(p,1.);
 let uv=q.xy*vec2f(.5,-.5)+vec2f(.5);
 if(any(uv<vec2f(.006))||any(uv>vec2f(.994))){return -1.;}
 if(nl<=.0001){return 0.;}
 let mobile=f.mode.z>.5;
 let texel=vec2f(1.)/vec2f(textureDimensions(shadow));
 let z=.5*q.z+.5-(.000032+.000092*(1.-abs(dot(n,f.sun.xyz))))*select(1.,2.26,mobile);
 if((!indoor&&f.mode.x>.5)||f.mode.y>.5||(mobile&&f.mode.x>.5)){
   return textureSampleCompareLevel(shadow,depthCheck,uv,z);
 }
 var span=0.;var occluders=0.;
 let probes=select(5,3,mobile);
 for(var i=0;i<probes;i++){
    let a=f32(i)*2.39996;
    let sampleUV=uv+vec2f(cos(a),sin(a))*texel*f32(i)*1.23;
    let v=textureLoad(shadow,vec2i(sampleUV/texel),0);
    if(z-v>.00028){span+=z-v;occluders+=1.;}
 }
 let maxRadius=select(6.6,7.5,indoor);
 let radius=clamp(.89+span*64./max(occluders,1.),.89,maxRadius)*select(1.,.52,mobile);
 var sum=0.;
 let taps=select(select(12,18,f.options.w>=0.&&indoor),5,f.mode.x>.5||mobile);
 for(var i=0;i<taps;i++){
   let a=f32(i)*2.39996+f.options.w*1.917;
   let tweak=vec2f(cos(a),sin(a))*sqrt((f32(i)+.43)/f32(taps));
   sum+=textureSampleCompareLevel(shadow,depthCheck,uv+tweak*texel*radius,z-.000014*radius);
 }
 return sum/f32(taps);
}
fn normalBump(n:vec3f,xy:vec2f,e:vec3f,g:vec3f,s:vec2f,t:vec2f)->vec3f{
 let det=s.x*t.y-s.y*t.x;
 if(abs(det)<1e-15){return n;}
 let dir=evenUnit((e*t.y-g*s.y)*sign(det));
 let b=evenUnit((g*s.x-e*t.x)*sign(det));
 return normalize(n*sqrt(max(.08,1.-dot(xy,xy)))+.78*(dir*xy.x+b*xy.y));
}
@fragment fn shade(s:Surface)->GBuffer{
 let mt=surfaces[s.mid];let cfg=mt.config;let flags=u32(cfg.x);
 let leaf=(flags&8u)!=0u&&s.mid!=213u&&s.mid!=268u&&s.mid!=269u;let glass=(flags&1u)!=0u;let sheer=(flags&2u)!=0u;
 let dx=dpdx(s.uv);let dy=dpdy(s.uv);
 let a=dpdx(s.world);let b=dpdy(s.world);
 var c=vec4f(mt.base.rgb,1.);
 var detail=vec4f(.5,.5,mt.base.w,mt.lamp.w);
 if(cfg.y>=0.){
   c=textureSampleGrad(highColor,tiled,s.uv,i32(cfg.y),dx*.90,dy*.90);
   detail=textureSampleGrad(highRelief,tiled,s.uv,i32(cfg.y),dx,dy);
 }else if(cfg.w>=0.){
   c=textureSampleGrad(tiles,tiled,s.uv,i32(cfg.w),dx*.79,dy*.79);
   detail=textureSampleGrad(relief,tiled,s.uv,i32(cfg.w),dx,dy);
 }
 if((flags&4u)!=0u){
   var cut=select(.36,.305,(flags&512u)!=0u);
   // Subpixel leaflets integrate the actual alpha coverage over the stationary
   // camera samples. The moving camera uses a fixed, stable coverage threshold.
   if(s.mid==266u){
     let rank=fract(dot(floor(s.pos.xy),vec2f(.06711056,.00583715)));
     let layer=fract(52.982*rank+f.options.w*.618034);
     cut=select(.33,.09+.79*layer,f.mode.x<.5);
   }
   if(c.a<cut){discard;}
 }
 let id=s.mid;var tile=c.rgb;let p=s.world;
 if(id==56u){
   tile=tile*1.52+vec3f(.018,.0118,.0071);
   detail.z=clamp(detail.z*1.38+.148,.36,.56);
 }
 let wo=normalize(pupilEye()-p);
 var geo=normalize(s.normal);
 if(dot(geo,wo)<0.){geo= -geo;}
 var geomN=normalBump(geo,detail.xy*2.-vec2f(1.),a,b,dx,dy);
 if(id==64u){
   // Separate the face of each wall mirror from the curved outer bevel.
   // Averaged rim normals bend long straight lines across the entire panel.
   let east=p.x>4.78&&p.y>5.5;
   let sheet=select(vec3f(0.,1.,0.),vec3f(1.,0.,0.),east);
   let lower=select(4.157,3.874,p.y<4.);
   let upper=select(select(4.345,4.775,p.x>.0),4.863,east);
   let depth=abs(dot(sheet,p)-select(upper,lower,p.z<3.7));
   let planar=select(-sheet,sheet,dot(wo,sheet)>.0);
   geomN=normalize(mix(geomN,planar,smoothstep(.0168,.0209,depth)));
 }
 let area=max(length(a),length(b));
 let axis0=a*dy.y-b*dx.y;
 let dir=select(evenUnit(axis0),select(vec3f(1,0,0),vec3f(0,1,0),abs(geomN.x)>.88),dot(axis0,axis0)<1.e-18);
 let dist=length(pupilEye()-p);
 let coat=finish(id,flags,p,geomN,dir,s.uv,area,tile,detail.z,dist);
 tile=coat.rgb;
 let n=coat.n;
 let nv=satur(dot(n,wo));
 let refl=reflect(-wo,n);
 if(glass){
   // A clean pane retains transmission but also records a specular hit. At
   // oblique angles it picks up more sky, or the room behind the viewer.
   let win=id==27u;
   let flask=id==133u||id==137u;
   let fluid=id==134u||id==138u||id==244u;
   let vessel=id==118u||id==119u;
   let appliance=id==119u&&p.y>7.40&&p.x>4.23&&p.x<4.85;
   let frost=id==189u;
   let fresnel=select(.039,.026,win)+.69*power5(1.-nv);
   var tint=select(tile*.028,vec3f(.041,.045,.042),win)+min(sky(refl),vec3f(.5))*select(.035,.017,win);
   var alpha=clamp(fresnel+select(.019,.005,win)+select(.14,.64,frost)*detail.z,.018,.56);
   var reflectance=select(1.15,.92,win)*fresnel;
   var kind=select(-1.,-2.,win);
   if(id==62u){
      // Diffusion in the blown shell around each tiny filament. The shell is
      // still transparent when the lighting circuit is switched off.
      let lamp=vec3f(1.47,.809,.315)*(.13+.71*nv*nv)*f.options.y;
      tint+=lamp/max(.065,alpha);
      reflectance*=.55;
   }
   if(flask||fluid){
      // Effective chord for the volume inside the bottle and thin absorbing
      // glass at its rim. One medium for each material, not a white overlay.
      let thickness=select(.26/max(.37,nv),.56+1.20*nv,fluid);
      let beer=exp(log(max(tile,vec3f(.008)))*thickness);
      let ambient=s.day.xyz+s.bulb.xyz*f.options.y;
      tint=beer*(vec3f(.067,.061,.049)+.42*ambient);
      alpha=clamp(1.-luma(beer)+.05,select(.14,.51,fluid),.92);
      reflectance*=select(1.14,.29,fluid);
      kind=-3.;
   }
   if(appliance||id==201u){
      tint=vec3f(.006,.008,.009);
      alpha=.91;reflectance=.138+fresnel*.63;kind=-4.;
   }
   if(vessel||flask||id==178u||appliance){
      let window=nearWindow(p,n,wo,.10);
      let glint=roomSpec(p,n,wo,.098,vec3f(.061),s.bulb.xyz+vec3f(.056))+window*(.038+.165*power5(1.-nv));
      tint+=min(glint/max(alpha,.075),vec3f(3.4));
      if(!appliance&&vessel){
        let rim=pow(1.-nv,2.);
        reflectance=clamp(.063+rim*.38,.055,.536);
        tint+=min(vec3f(.24),vec3f(.074,.089,.091)*(.1+2.1*rim));
      }
   }
   if(f.mode.z>.5&&f.mode.x>.5){reflectance*=.28;}
   if(frost){reflectance*=.31;}
   let r=clamp(max(detail.z,.038),.038,.66);
   return GBuffer(vec4f(tint,alpha),vec4f(n,dist),vec4f(vec3f(reflectance),r),vec4f(tile,kind));
 }
 let indoor=p.x> -6.74&&p.x<7.42&&p.y> -.98&&p.y<8.7&&p.z>.32&&p.z<7.3;
 let ao=s.bulb.w;let lightOn=f.options.y;
 var d=s.day.rgb+s.bulb.rgb*lightOn*.9;
 var fill=select(vec3f(.087,.100,.125),vec3f(.0085,.0079,.0076),indoor)*(.23+ao*.77);
 if(leaf){fill=select(vec3f(.047,.056,.039)*(.42+1.19*ao),vec3f(.009,.011,.007)*(.4+ao),indoor);}
 if((flags&512u)!=0u){fill=vec3f(.087,.128,.106)*(.48+.83*ao);}
 if(p.z<.17&&id==213u){
    let layer=smoothstep(3.6,7.4,dist);
    let cover=.96+.27*fleck(p.xy*8.7)+.23*fleck(p.xy*53.);
    tile*=mix(vec3f(.202,.272,.144),vec3f(.486,.627,.376),layer)*cover;
 }
 if((id==29u||id==30u)&&p.x< -.89&&p.x> -1.18&&p.y<.22&&p.y> -1.42&&p.z>.48&&p.z<3.4){tile*=vec3f(.37,.32,.30);}
 if(id==262u||id==263u){fill+=vec3f(.019,.027,.036);}
 if((flags&16u)!=0u){d=(d*.72+vec3f(.099,.087,.075))*min(1.13,.43+ao);fill=vec3f(0);}
 d+=fill;
 if(((id>=206u&&id<=212u)||id==263u)&&p.z<.055&&p.z> -.17&&p.y< -9.55){
    d=mix(d,vec3f(.274,.306,.344)*(.40+.60*ao),.20);
 }
 if(id==54u){
   let backlight=.68+.32*abs(dot(geo,vec3f(.51,.79,.22)));
   d=min(d,vec3f(.51,.465,.41))*.79+vec3f(.08,.077,.066)*backlight*(.48+ao*.61);
 }
 let sun=f.sun.xyz;
 let sunlight=f.solar.xyz;
 let cosine=dot(n,sun);
 let nl=select(max(cosine,0.),abs(cosine),leaf);
 let shine=visibility(p,geo,nl,indoor||sheer);
 let sunClip=abs((f.lightVP*vec4f(p,1.)).xy);
 let cascade=1.-smoothstep(.88,.986,max(sunClip.x,sunClip.y));
 let transLight=filteredSun(p,shine,leaf);
 let direct=vec3f(max(0.,shine))+transLight;
 let keyMix=cascade*select(.996,.84,leaf);
 let beam=select(mix(vec3f(s.day.w),direct*nl,keyMix),vec3f(s.day.w),shine<0.);
 if(sheer){
   let fold=satur(abs(dot(geo,vec3f(.31,.86,.2))));
   let alpha=clamp(.282+mt.layer.x*.32+.31*pow(1.-nv,1.9)+.042*fleck(s.uv*104.),.24,.71);
   let cloth=tile*(.27*d+vec3f(.231,.224,.211)*(.50+.67*fold)+sunlight*(.14*beam+.22*s.day.w));
   return GBuffer(vec4f(cloth,alpha),vec4f(geo,dist),vec4f(0,0,0,1),vec4f(0));
 }
 let key=sunlight*beam*select(1.,.42,id==54u);
 let fabric=(flags&32u)!=0u||id==56u;
 var f0=mix(vec3f(.04+.019*mt.layer.w),tile,detail.w);
 if(leaf){f0=vec3f(.028);}
 if(fabric){f0=vec3f(.016);}
 let rough=coat.rough;
 let fr=power5(1.-nv);
 let fresnel=f0+(vec3f(1.)-f0)*fr;
 var reflectWeight=fresnel*(1.-.82*rough*rough)*coat.shine;
 if(leaf){reflectWeight*=.57;}
 if(fabric){reflectWeight*=.51;}
 let diffuse=tile*(1.-detail.w)*(vec3f(1.)-fresnel*.49);
 var diffuseLight=diffuse*d;
 var color=diffuseLight+diffuse*key;
 if(leaf){
   let forwardScatter=power5(satur(dot(-wo,sun)));
   let back=smoothstep(-.05,.24,-cosine);
   let side=mix(diffuse,coat.tr*(1.+.67*forwardScatter),back);
   let rim=pow(1.-nv,2.1);
   let thinSky=coat.tr*d*vec3f(.12,.135,.097);
   color=diffuseLight+thinSky+side*key+rim*.07*tile*d;
   if((flags&16384u)!=0u||(id>=280u&&id<=287u&&p.z<.205)){
      // Under a dense canopy less skylight reaches the lower leaf blade.
      let depth=satur(s.uv.y);
      let h=smoothstep(.04,.112,p.z);
      color*=.19+.52*depth+.31*h;
      color+=tile*vec3f(.052,.061,.035)*depth;
   }
 }
 if(fabric){
   let plush=select(.84,1.58,id==194u||id==107u||id==109u);
   let threads=pow(1.-nv,2.5);
   let scatter=sqrt(tile)*(.18+mt.layer.z*.7)*plush;
   color+=scatter*(d+.44*key)*(.065+threads);
 }
 if(shine>0.&&cosine>0.&&nv>0.){
   // Finite solar disc and a pixel footprint cap keep tiny reflective
   // leaves from becoming high-energy single-pixel flashes.
   let footprint=select(0.,.127*smoothstep(.002,.028,area),leaf);
   let spec=ggx(n,sun,wo,max(.142,rough+footprint),f0);
   let ceiling=select(select(3.45,.065,fabric),.17,leaf);
   color+=sunlight*shine*min(spec,vec3f(ceiling))*coat.shine;
 }
 if(indoor&&!leaf&&dist<12.&&mt.lamp.r<.01){
   color+=roomSpec(p,n,wo,rough,f0,s.bulb.xyz)*coat.shine;
 }
 if((flags&16u)!=0u&&p.z<3.37&&p.z>1.89&&p.y>4.7&&p.y<6.28&&p.x>3.3&&p.x<4.56){
   color+=tile*vec3f(.50,.29,.12)*lightOn;
 }
 if(indoor&&(flags&128u)==0u&&rough<.48&&dist<9.5&&(detail.w>.39||rough<.223)&&!leaf&&!fabric){
   let aperture=nearWindow(p,n,wo,rough);
   color+=reflectWeight*aperture*select(.46,.68,detail.w>.55);
 }
 if(detail.w>.55&&(flags&128u)==0u){reflectWeight*=.84;}
 var amount=1.-smoothstep(.42,.67,rough);
 if(detail.w>.3||mt.layer.w>.16){amount=1.;}
 if(leaf){amount=.52*(1.-smoothstep(3.6,9.5,dist));}
 if(fabric){amount=0.;}
 color+=reflectWeight*d*(1.-amount)+mt.lamp.rgb*lightOn;
 if(detail.w>.3&&(flags&128u)==0u){
   let gradient=mix(vec3f(.04,.024,.012),vec3f(.22,.18,.135),refl.z*.5+.5);
   color+=reflectWeight*(d*.17+.10*gradient+.12*s.bulb.rgb*lightOn);
 }
 if(!indoor&&dist>9.){
   let haze=1.-exp(-.00194*(dist-9.));
   let scatter=pow(max(dot(-wo,sun),.0),5.);
   color=mix(color,vec3f(.51,.669,.87)+sunlight*.22*scatter,haze);
 }
 // Store material reflectivity and the indirect share for contact and
 // bounce corrections, so direct light is not darkened a second time.
 let share=satur(luma(diffuseLight)/max(.0001,luma(color)));
 let response=select(diffuse,vec3f(0.),leaf||(fabric&&id==47u)||mt.lamp.r>.1);
 return GBuffer(vec4f(max(color,vec3f(0)),1.),vec4f(n,dist),vec4f(reflectWeight*amount,rough),vec4f(response,share));
}`
