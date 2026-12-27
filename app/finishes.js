// All procedural detail is anchored to the model, not the pixel. Limit its
// bandwidth to the pixel footprint both in the still view and while walking.
export const finishWGSL=`
struct Emitter{source:vec4f, tint:vec4f}
@group(0) @binding(12) var blockers:texture_depth_2d;
@group(0) @binding(13) var optical:texture_2d<f32>;
@group(0) @binding(14) var<storage,read> lamps:array<Emitter>;
const gold=6.28318530718;
fn hashCell(p:vec2f)->f32 {
 var t=fract(vec3f(p.xyx)*vec3f(.1031,.103,.0973));
 t+=vec3f(dot(t,t.yzx+vec3f(33.33)));
 return fract((t.x+t.y)*t.z);
}
fn fleck(st:vec2f)->f32 {
 let cell=floor(st);let d=fract(st);let k=d*d*(3.-2.*d);
 return mix(mix(hashCell(cell),hashCell(cell+vec2f(1,0)),k.x),
            mix(hashCell(cell+vec2f(0,1)),hashCell(cell+vec2f(1,1)),k.x),k.y)-.5;
}
fn evenUnit(d:vec3f)->vec3f{return d*inverseSqrt(max(dot(d,d),1e-15));}
fn luma(col:vec3f)->f32{return dot(col,vec3f(.2126,.7152,.0722));}
fn worldUV(p:vec3f,n:vec3f)->vec2f{
 let v=abs(n);
 return select(select(p.yz,p.xz,v.y>v.x),p.xy,v.z>max(v.x,v.y));
}
fn perturb(n:vec3f,axis:vec3f,delta:vec2f)->vec3f{
 let across=evenUnit(cross(n,axis));
 return normalize(n+delta.x*cross(across,n)+across*delta.y);
}
fn ggx(n:vec3f,L:vec3f,V:vec3f,rough:f32,f0:vec3f)->vec3f{
 let nv=max(dot(n,V),.006);let nl=satur(dot(n,L));
 let H=evenUnit(L+V);let nh=satur(dot(n,H));
 let a=sq(max(rough,.093));let a2=a*a;
 let visibility=.25*nl/((nv*(1.-a*.5)+a*.5)*(nl*(1.-a*.5)+a*.5));
 let d=a2/max(1e-8,sq((nh*a)*(nh*a)+(1.-nh*nh)));
 let f90=satur(50.*max(max(f0.r,f0.g),f0.b));
 return (f0+(vec3f(f90)-f0)*power5(1.-satur(dot(V,H))))*d*visibility;
}
// Diffuse illumination is already baked with shadowing. Only integrate the
// finite source highlight here, modulated by measured lamp irradiance.
fn roomSpec(P:vec3f,N:vec3f,V:vec3f,r:f32,F:vec3f,indirect:vec3f)->vec3f{
 if(f.options.y<.01||r>.84||luma(indirect)<.001){return vec3f(0.);}
 let xy=vec2u(clamp(floor(P.xy+vec2f(8,2)),vec2f(0.),vec2f(15,10)));
 let index=4u*(xy.x+16u*xy.y+select(0u,176u,P.z>=3.74));
 var sum=vec3f(0.);
 let reflectV=reflect(-V,N);
 let taps=select(4u,2u,f.mode.y>.5||f.mode.z>.5);
 for(var j=0u;j<taps;j++){
   let lamp=lamps[index+j];
   let delta=lamp.source.xyz-P;let d2=dot(delta,delta);
   if(d2>17.5||dot(delta,N)<=.0){continue;}
   let rad=lamp.source.w;let cone=rad*inverseSqrt(.06+d2);
   let alpha=clamp(sqrt(r*r+.51*cone),.115,.96);
   let correction=reflectV*max(.0,dot(reflectV,delta))-delta;
   let l=evenUnit(delta+correction*min(.73,rad/max(length(correction),.01)));
   let falloff=(1.-smoothstep(5.6,17.5,d2))/(.11+d2);
   let visibility=smoothstep(.0002,.041,luma(indirect));
   let power=lamp.tint.w*.031*falloff*visibility;
   sum+=lamp.tint.xyz*power*ggx(N,l,V,alpha,F);
 }
 return min(sum,vec3f(3.8))*f.options.y;
}
// The glass bounds and the visibility mask use the very same wall openings as
// the exported model. Integrate the reflected window rectangle against a soft
// cone. This high-frequency term is also present behind a clear shower screen.
fn portalMask(i:u32)->u32{
 let word=lamps[1434u+i/8u];
 let v=select(word.source,word.tint,(i&4u)!=0u);
 return u32(v[i&3u]);
}
fn nearWindow(p:vec3f,n:vec3f,wo:vec3f,rough:f32)->vec3f{
 if(p.x< -6.61||p.x>7.38||p.y< -.94||p.y>8.46||p.z<.34||p.z>7.08){return vec3f(0.);}
 let xy=clamp((p.xy+n.xy*.062+vec2f(8.,2.))*4.-.5,vec2f(0.),vec2f(62.99,42.99));
 let base=u32(xy.x)+64u*u32(xy.y)+select(0u,2816u,p.z>=3.74);
 let masks=vec4u(portalMask(base),portalMask(base+1u),portalMask(base+64u),portalMask(base+65u));
 let anyPane=masks.x|masks.y|masks.z|masks.w;
 let v=reflect(-wo,n);
 let start=select(1408u,1421u,p.z>=3.74);
 let lerp=fract(xy);
 var result=vec3f(0.);
 for(var j=0u;j<13u;j++){
   let flag=1u<<j;
   if((flag&anyPane)==0u){continue;}
   let rect=lamps[start+j];
   let normalX=rect.source.w>.5;
   let delta=rect.source.xyz-p;
   let into=select(v.y,v.x,normalX);
   let dz=select(delta.y,delta.x,normalX);
   if(into*dz<=.0001||abs(into)<.075){continue;}
   let dist=dz/into;
   let strike=(v*dist-delta);
   let offset=abs(vec2f(select(strike.x,strike.y,normalX),strike.z));
   let halfExtent=rect.tint.xy;
   let spread=max(.012,dist*(.010+rough*rough*.94));
   if(any(offset>halfExtent+spread)){continue;}
   let visible=select(vec4f(0.),vec4f(1.),(masks&vec4u(flag))!=vec4u(0u));
   let visibility=mix(mix(visible.x,visible.y,lerp.x),mix(visible.z,visible.w,lerp.x),lerp.y);
   let soft=1.-smoothstep(halfExtent-spread,halfExtent+spread,offset);
   let coverage=soft.x*soft.y*min(1.,halfExtent.x*halfExtent.y/(spread*spread+.001));
   let mullion=smoothstep(.0,.025+spread,offset.x);
   let skyMix=smoothstep(-.32,.64,v.z);
   let day=mix(vec3f(.21,.249,.169),vec3f(.873,1.04,1.24),skyMix);
   result+=day*coverage*visibility*rect.tint.z*(.61+.39*mullion);
 }
 return min(result,vec3f(1.35));
}
fn filteredSun(p:vec3f,visibility0:f32,leaf:bool)->vec3f{
 if(visibility0>.985||p.z>12.){return vec3f(0.);}
 let q=f.lightVP*vec4f(p,1.);
 let uv=q.xy*vec2f(.5,-.5)+vec2f(.5);
 if(max(abs(q.x),abs(q.y))>=.989){return vec3f(0.);}
 let solid=textureSampleCompareLevel(blockers,depthCheck,uv,.5*q.z+.5-.00031);
 let beer=textureSampleLevel(optical,linearRepeat,uv,0.);
 let fraction=satur(solid-visibility0)*satur((1.-beer.b)*2.1);
 return fraction*beer.rgb*select(.16,.255,leaf);
}
struct Coat{rgb:vec3f, n:vec3f, rough:f32, tr:vec3f, shine:f32}
fn finish(mid:u32,flags:u32,p:vec3f,normal:vec3f,axis:vec3f,uv:vec2f,foot:f32,mt:vec3f,raw:f32,dist:f32)->Coat{
 var albedo=mt;var n=normal;var r=raw;
 var trans=vec3f(0.);var sheen=1.;
 let heavy=f.mode.y<.5&&f.mode.z<.5;
 let coarse=1.-smoothstep(.016,.043,foot);
 let fine=1.-smoothstep(.0014,.0064,foot);
 let micro=1.-smoothstep(.0004,.0021,foot);
 let st=worldUV(p,n);let phase=f32(mid)*.873;
 let organic=(flags&8u)!=0u&&mid!=213u&&mid!=268u&&mid!=269u;
 let fibre=(flags&32u)!=0u||mid==56u;
 let pavement=mid==262u||mid==263u;
 let stone=mid==0u||mid==1u||mid==31u||mid==9u||mid==20u||mid==24u||mid==21u||mid==206u||mid==208u||(mid>=209u&&mid<=212u)||mid==59u||pavement||(flags&2048u)!=0u;
 let wood=(mid>=2u&&mid<=8u)||mid==10u||mid==29u||mid==30u||mid==34u||mid==35u||mid==55u||mid==94u||mid==132u||mid==145u;
 let polished=mid==44u||mid==65u||mid==99u||mid==101u;
 let glaze=mid==45u||mid==46u||mid==115u||mid==120u||mid==129u||mid==165u||mid==173u||mid==205u||(mid>=11u&&mid<=17u);
 let bark=mid==264u||mid==265u||mid==235u||mid==233u||mid==60u||mid==90u;
 let scaleDetail=coarse*select(.50,1.,heavy);
 if(organic){
    let proc=(flags&1024u)!=0u;
    let tree=(flags&512u)!=0u||(proc&&p.z>2.1);
    let petal=(mid>=78u&&mid<=89u)||(mid>=221u&&mid<=229u)||(flags&8192u)!=0u;
    let s=st*vec2f(17.,21.)+p.zx*7.18;
    let cluster=fleck(st*1.96+p.zy*.84);
    let var0=fleck(s+vec2f(phase));
    let wet=satur(.38+1.3*var0+.48*cluster);
    let hue=cluster*.36+var0*.27;
    albedo*=vec3f(1.+hue,1.+.42*hue,1.-.55*hue);
    if(tree){
      albedo*=vec3f(.83,1.,.79)*(.96+.24*cluster);
    }
    // The added shoots have leaf-local UVs. Existing botanic meshes use
    // physical units and leaf atlases. Preserve their own midrib directions.
    let along=select(uv.y*14.,uv.y,proc);
    let across=select(uv.x*44.,uv.x*2.-1.,proc);
    let vein=abs(across);let spine=(1.-smoothstep(.008,.083,vein))*fine;
    let rib=sin(gold*(along*9.-vein*(1.38+along*.85)));
    let detail=scaleDetail*(.32+.68*fine);
    let veins=(spine*.66+.49*pow(max(rib,0.),8.)*fine)*scaleDetail;
    let tip=select(0.,smoothstep(.68,1.,along),proc);
    let blemish=satur((var0-.23)*5.+tip*.49);
    if(petal){
      let bands=sin(across*57.+sin(along*10.));
      albedo*=vec3f(.99,.93,.915)*(.88+.13*var0+.049*bands*fine);
      if(proc){
        let rose=pow(vein,3.)*smoothstep(.54,1.,along);
        albedo*=mix(vec3f(.67,.46,.248),vec3f(1.,.99,1.11),smoothstep(.01,.46,along));
        albedo*=mix(vec3f(1.),vec3f(.98,.56,.67),rose*.6);
      }
      trans=pow(albedo,vec3f(.84))*.55;
      r=.49-.12*wet;sheen=.22;
    }else{
      albedo=mix(albedo,albedo*vec3f(1.31,1.04,.69),blemish*.49);
      albedo*=1.+.24*veins;
      trans=pow(albedo,vec3f(.74))*vec3f(.88,1.02,.41)*(.70-.38*veins-.25*blemish);
      r=clamp(mix(.56,.285,wet)+.085*veins+.045*cluster,.29,.65);
      sheen=select(.65,.51,tree);
    }
    if(detail>.01){
      let waves=vec2f(.082*rib*fine-.115*sign(across)*spine,.083*var0);
      n=perturb(n,axis,detail*waves);
    }
 }else if(fibre){
    // Warp and weft are in metres; make their frequency fade before aliasing.
    let loopPile=mid==107u||mid==188u||mid==124u||mid==108u||mid==202u;
    let density=select(379.,238.,loopPile);
    let thread=uv*density;
    let grain=heavy&&fine>.001;
    let flakes=fleck(uv*53.+vec2f(phase));
    let yarn=fleck(uv*vec2f(2.2,50.6));
    let base=fleck(uv*5.6+vec2f(phase));
    let lint=select(.35,.58,loopPile);
    albedo*=clamp(1.+.085*base+.07*yarn+.11*flakes*coarse,.83,1.14);
    if(grain){
       let h=fleck(thread*.78);let k=fleck(thread*.68+vec2f(18.,8.));
       let pick=sin(gold*thread.x+flakes);
       let weft=sin(gold*thread.y+h*.71);
       let relief=vec2f(h,k)*lint*fine+vec2f(pick,weft)*(.15*micro);
       n=perturb(n,axis,relief);
       albedo*=1.+(h*.22+k*.15)*fine+.064*pick*weft*micro;
    }
    r=clamp(max(.56,r)+.12*flakes,.48,.956);sheen=.34;
 }else if(wood||polished){
    let base=fleck(st*3.);
    let lines=uv+vec2f(0.,.004*sin(36.*uv.x+phase)+.012*base);
    let ray0=fleck(lines*vec2f(7.,228.));
    let grain=fleck(lines*vec2f(31.,471.));
    if(wood){
      let w=ray0*.29*coarse+grain*.28*fine+.107*base;
      albedo*=vec3f(1.+.69*w,1.+w,1.+1.17*w);
      r=clamp(r*.86+ray0*.14+grain*.10*fine,.225,.51);
      n=perturb(n,axis,vec2f(.022*base,.068*ray0+.051*grain*fine)*scaleDetail);
      sheen=1.26;
    }else{
      let mineral=fleck(st*83.);
      r=clamp(r*.79+.053*mineral+.045*base,.14,.42);
      n=perturb(n,axis,vec2f(mineral,grain)*.018*scaleDetail);
      sheen=1.35;
    }
 }else if(stone||bark||mid==144u||(flags&4096u)!=0u){
    let lime=mid==9u||mid==20u||mid==24u;
    let hide=mid==144u;
    let soil=mid==59u||mid==206u;
    let coord=select(st,st*vec2f(2.8,.68),bark);
    let mottled=fleck(st*2.1+vec2f(phase));
    let rock=fleck(coord*23.+vec2f(phase));
    let grain=fleck(coord*117.);
    let tooth=fleck(coord*137.+vec2f(12.,5.));
    let co=select(select(.195,.285,bark||soil),.067,lime);
    let pitting=select(.104,.26,soil||bark||pavement);
    let grit=select(0.,fleck(coord*342.),heavy)*fine;
    let delta=co*(mottled+.41*rock)+scaleDetail*pitting*(grain+.84*grit+.34*tooth);
    albedo*=clamp(1.+delta,.61,1.32);
    if(mid==262u){
       // Colour follows the size and type of mineral inclusions in the chip seal.
       let granite=smoothstep(.19,.438,grain+.24*rock)*scaleDetail;
       albedo=albedo*vec3f(.78,.795,.793)+vec3f(.055,.051,.045)*granite;
       r=clamp(.71-.29*granite-.135*grit,.39,.93);
    }
    if(bark){albedo*=vec3f(.98,.935,.89);r=max(.69,r);sheen=.59;}
    if(soil){albedo*=vec3f(.77,.79,.74);}
    if(hide){r=mix(.33,.51,.5+rock);sheen=1.31;}
    let bump=select(select(.19,.39,soil||bark||pavement),.066,lime);
    n=perturb(n,axis,(vec2f(grain,tooth)*coarse+vec2f(grit,-grit*.6))*bump*scaleDetail);
    r=clamp(r+.084*tooth+.105*rock,.20,.965);
 }else if(glaze){
    let speck=fleck(st*81.+vec2f(phase));
    n=perturb(n,axis,vec2f(speck,fleck(st*147.))*.019*scaleDetail);
    r=clamp(.125+.16*r+.037*speck,.107,.255);sheen=1.47;
 }else if(mid==18u||mid==19u||mid==25u||mid==28u||mid==32u||mid==117u||
          mid==125u||mid==126u||mid==127u||mid==199u||mid==207u){
    let brushed=fleck(st*vec2f(6.9,364.)+vec2f(phase))*fine;
    let ox=fleck(st*17.);
    n=perturb(n,axis,vec2f(.019*ox,.047*brushed)*scaleDetail);
    let plated=mid==28u||mid==117u||mid==126u;
    r=clamp(r*select(1.,.81,plated)+.071*brushed+.072*ox,.105,.653);
    if(plated){sheen=1.09;}
    albedo*=1.+.14*ox+.12*brushed;
 }
 return Coat(max(vec3f(.0003),albedo),n,clamp(r,.035,.98),trans,sheen);
}
`
