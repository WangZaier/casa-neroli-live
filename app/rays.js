// Screen rays start at the exact raster hit and travel in the same world as the
// primary camera. Off-screen objects and objects behind the eye can be reflected.
export const traverse=`
precision highp usampler2D;
uniform highp usampler2D boundsTree;
uniform highp usampler2D triangles;
uniform int nodeCount;
uniform sampler2D surfaceMap,weightMap,albedoMap;
uniform mat3 rayFrame;
uniform vec3 eyePosition;
uniform vec2 imageSize;
uniform int iteration;
uniform bool traveling;
uniform float viewSpread;
uniform sampler2D lastSample;
varying vec2 uv0;
const vec3 ext=vec3(40.,45.,16.)/65535.;
const vec3 startAt=vec3(-20.,-25.,-2.);
ivec2 loc(int k){return ivec2(k&4095,k>>12);}
float noise(vec2 p){
 vec3 a=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));
 a+=dot(a,a.yzx+33.33);return fract((a.x+a.y)*a.z);
}
vec3 direction(vec2 p){return normalize(rayFrame*vec3(p*2.-1.,1.));}
vec3 unpackRadiance(uint v){
 return 5.*pow(vec3(v&255u,(v>>8u)&255u,(v>>16u)&255u)/255.,vec3(2.222222));
}
vec3 hitPosition(uint a,uint z){return vec3(a&65535u,a>>16u,z)*ext+startAt;}
vec3 hitLight(int triangle,vec3 bary,vec3 rd){
  uvec4 m=texelFetch(triangles,loc(triangle+1),0);
  uvec4 li=texelFetch(triangles,loc(triangle+2),0);
  vec2 uv=unpackHalf2x16(m.y)*bary.x+unpackHalf2x16(m.z)*bary.y+unpackHalf2x16(m.w)*bary.z;
  int id=int((m.x>>16u)&32767u);
  vec4 cfg=texelFetch(lut,ivec2(3,id),0);
  vec4 base=texelFetch(lut,ivec2(0,id),0);
  vec4 light=texelFetch(lut,ivec2(1,id),0);
  int flags=int(cfg.x);
  vec3 albedo=cfg.w<0.?base.rgb:textureLod(blocks,vec3(uv,cfg.w),1.8).rgb;
  vec3 d=unpackRadiance(li.x)*bary.x+unpackRadiance(li.y)*bary.y+unpackRadiance(li.z)*bary.z+unpackRadiance(li.w)*lightsOn;
  if((flags&2)!=0)d=.38*d+vec3(.265,.25,.22);
  if((flags&128)!=0)return vec3(.11,.095,.08);
  return max(vec3(0.),albedo*(d*(1.-.55*light.w)+.095*light.w)+light.rgb*lightsOn);
}
vec4 castRay(vec3 p,vec3 rd){
  vec3 inv=1./(mix(sign(rd),vec3(1.),lessThan(abs(rd),vec3(1.e-7)))*max(vec3(1.e-7),abs(rd)));
  vec3 stepSize=inv*ext,os=(startAt-p)*inv;
  int cursor=0,index=-1;
  vec3 bary=vec3(0.);
  float closest=48.;
  for(int it=0;it<470;it++){
    if(cursor>=nodeCount)break;
    uvec4 box=texelFetch(boundsTree,loc(cursor),0);
    int num=int(box.w>>24u);
    int next=int(box.w&0xffffffu);
    vec3 nearPlane=vec3(box.xyz&65535u)*stepSize+os;
    vec3 farPlane=vec3(box.xyz>>16u)*stepSize+os;
    vec3 near3=min(nearPlane,farPlane),far3=max(nearPlane,farPlane);
    float d0=max(max(near3.x,near3.y),max(near3.z,.0035));
    float d1=min(min(far3.x,far3.y),min(far3.z,closest));
    if(d0>d1+.001){cursor=num==0?next:cursor+1;continue;}
    cursor++;
    if(num==0)continue;
    for(int j=0;j<8;j++){
      if(j>=num)break;
      int root=(next+j)*3;
      uvec4 t=texelFetch(triangles,loc(root),0);
      uvec4 more=texelFetch(triangles,loc(root+1),0);
      vec3 a=hitPosition(t.x,t.w&65535u);
      vec3 e1=hitPosition(t.y,t.w>>16u)-a;
      vec3 e2=hitPosition(t.z,more.x&65535u)-a;
      // Möller–Trumbore, no culling for single-sided shells.
      vec3 h=cross(rd,e2);
      float det=dot(e1,h);
      if(abs(det)<1.e-11)continue;
      float k=1./det;
      vec3 off=p-a;
      float v=dot(off,h)*k;
      if(v<0.||v>1.)continue;
      vec3 q=cross(off,e1);
      float w=dot(rd,q)*k;
      if(w<0.||w+v>1.)continue;
      float d=dot(q,e2)*k;
      if(d<.006||d>closest)continue;
      vec3 weights=vec3(1.-v-w,v,w);
      if((more.x>>31u)!=0u){
        int id=int((more.x>>16u)&32767u);
        vec4 cfg=texelFetch(lut,ivec2(3,id),0);
        vec2 uv=unpackHalf2x16(more.y)*weights.x+unpackHalf2x16(more.z)*weights.y+unpackHalf2x16(more.w)*weights.z;
        if(cfg.w>=0.&&textureLod(blocks,vec3(uv,cfg.w),1.45).a<.32)continue;
      }
      index=root;closest=d;bary=weights;
    }
  }
  vec3 col=sky(rd);
  if(index>=0)col=hitLight(index,bary,rd);
  return vec4(col,closest);
}
vec3 spreadRay(vec3 r,float a,float e,float width){
  vec3 u=normalize(cross(r,abs(r.z)>.9?vec3(1.,0.,0.):vec3(0.,0.,1.)));
  vec3 v=cross(r,u);
  float t=6.2831853*a;
  return normalize(r+width*sqrt(e)*(cos(t)*u+sin(t)*v));
}
float contact(vec3 p,vec3 n,float depth,float r,float f){
    float radius=clamp(.27/(depth*viewSpread),.01,.23);
    float occ=0.;
    float t=r*6.2831853;
    vec2 d=vec2(cos(t),sin(t));
    for(int j=0;j<12;j++){
       d=mat2(-.737369,.675490,-.675490,-.737369)*d;
       float k=(float(j)+.6+.45*f)/12.;
       vec2 t0=uv0+d*((k*k*.91+.09*k)*radius)*vec2(1.,imageSize.x/imageSize.y);
       if(min(t0.x,t0.y)<.0||max(t0.x,t0.y)>1.)continue;
       vec4 s=textureLod(surfaceMap,t0,0.);
       vec3 delta=direction(t0)*s.w-p;
       float d2=max(.000001,dot(delta,delta));
       float horizon=clamp((dot(n,delta)-.0016-.00045*depth)*inversesqrt(d2)-.06,0.,1.);
       occ+=horizon*(1.-smoothstep(.018,.084,d2));
    }
    return 1.-min(.51,occ*.102);
}
void main(){
  vec4 g=textureLod(surfaceMap,uv0,0.);
  if(g.w<.025||g.w>70.){gl_FragColor=vec4(0.,0.,0.,1.);return;}
  vec3 n=normalize(g.xyz);
  vec3 rd=direction(uv0),p=rd*g.w;
  vec4 w=textureLod(weightMap,uv0,0.);
  float a=fract(noise(gl_FragCoord.xy)+float(iteration)*.75487766);
  float b=fract(noise(gl_FragCoord.yx+52.5)+float(iteration)*.56984029);
  float ao=contact(p,n,g.w,a,b);
  float wMax=max(max(w.x,w.y),w.z);
  vec3 spec=vec3(0.);
  if(wMax>.0024&&(!traveling||wMax>.032||w.w<.31)){
    vec3 r=reflect(rd,n);
    float width=pow(w.a,2.)*(traveling?.26:1.31);
    vec3 dr=spreadRay(r,a,b,width);
    if(dot(dr,n)<.01)dr=normalize(dr+n*(.018-dot(dr,n)));
    vec4 hit=castRay(eyePosition+p+n*.005,dr);
    float depth=hit.w;vec3 refl=hit.xyz;
    vec3 pos=eyePosition+p;
    bool inside=pos.x>-6.6&&pos.x<7.38&&pos.y>-.92&&pos.y<8.43&&pos.z>.36&&pos.z<7.3;
    if(depth>47.99&&inside)refl*=.42;
    float lim=(w.w<.12?7.:wMax>.12?2.1:1.18);
    vec3 radiance=min(vec3(lim),refl);
    float rBias=smoothstep(.25,.50,w.a);
    vec3 ambient=inside?vec3(.138,.115,.09):vec3(.24,.26,.285);
    spec=w.xyz*mix(radiance,ambient,(traveling?.49:.33)*rBias);
  }
  else if(traveling)spec=w.xyz*vec3(.135,.12,.102);
  vec4 now=vec4(spec,ao);
  if(iteration>0)now=mix(textureLod(lastSample,uv0,0.),now,1./float(iteration+1));
  gl_FragColor=now;
}
`
export const compose=`
uniform sampler2D albedoMap,surfaceMap,weightMap,secondary;
uniform float accumulation;
uniform sampler2D lastColor;
uniform bool traveling;
varying vec2 uv0;
vec3 finalColor(){
  vec4 g=textureLod(surfaceMap,uv0,0.);
  vec3 direct=textureLod(albedoMap,uv0,0.).rgb;
  if(g.w<=.01)return direct;
  vec4 w=textureLod(weightMap,uv0,0.);
  vec4 center=textureLod(secondary,uv0,0.);
  vec2 dx=1./vec2(textureSize(secondary,0));
  float factor=traveling?1.:.77;
  float rad=clamp(w.w*w.w*18.,.56,2.42);
  float radius=mix(rad,1.05,clamp(accumulation*.036,0.,1.));
  vec3 n=normalize(g.xyz);
  vec4 accum=center*1.43;
  float weights=1.43;
  // Edge-aware resolve. The base, albedo grain and normals stay at viewport resolution.
  for(int i=0;i<10;i++){
    float a=float(i)*2.39996;
    vec2 pos=uv0+vec2(cos(a),sin(a))*dx*(.6+radius*sqrt(float(i)/10.))*factor;
    vec4 v=textureLod(surfaceMap,pos,0.);
    float c0=clamp(dot(v.xyz,n),0.,1.);
    float d=abs(g.w-v.w);
    float l=clamp(1.-d/(.016+.019*g.w),0.,1.);
    float weight=l*pow(c0,16.);
    accum+=textureLod(secondary,pos,0.)*weight;weights+=weight;
  }
  accum/=weights;
  vec3 spec=mix(center.xyz,accum.xyz,smoothstep(.06,.28,w.w));
  float ao=clamp(accum.w,.49,1.);
  return direct*ao+spec*sqrt(ao);
}
void main(){
  vec3 linearLight=finalColor();
  vec3 color=film(linearLight);
  float noise=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5;
  if(!traveling&&accumulation>1.){
    color=mix(textureLod(lastColor,uv0,0.).rgb,color,1./accumulation);
  }
  gl_FragColor=vec4(clamp(color+noise/255./accumulation,0.,1.),1.);
}
`
