// Static metre-space transport. Trace from the actual eye through every pixel.
// Daylight and switched fixtures are independent irradiance fields.
#include <optix.h>
#include "house.h"
#include "math.cuh"
extern "C" { __constant__ Scene rt; }
F V rgbLinear(V c){return v(linear(c.x),linear(c.y),linear(c.z));}
F V safe(V c,float m){return v(fminf(m,fmaxf(0,c.x)),fminf(m,fmaxf(0,c.y)),fminf(m,fmaxf(0,c.z)));}
F V reflect3(V i,V n){return i-n*(2*dot(i,n));}
F Q unpack(UInt c){return make_float4(c&255,(c>>8)&255,(c>>16)&255,c>>24);}
F Q mix4(Q a,Q b,float t){return q(lerp(v(a),v(b),t),a.w+(b.w-a.w)*t);}
F Q sampleTex(const Surface&m,float u,float t,UInt offset=0){
    int w=m.w;
    if(!w)return q(m.base,1.f);
    float x=(u-floorf(u))*w-.5f,y=(t-floorf(t))*w-.5f;
    int l=int(floorf(x)),b=int(floorf(y));x-=l;y-=b;
    int xl=l&(w-1),xr=(l+1)&(w-1);
    auto t0=rt.tex+m.index+offset*w*w;
    auto t1=t0+(b&(w-1))*w,t2=t0+((b+1)&(w-1))*w;
    Q a=mix4(mix4(unpack(t1[xl]),unpack(t1[xr]),x),mix4(unpack(t2[xl]),unpack(t2[xr]),x),y);
    return q(v(a)/255.f,a.w/255.f);
}
F V albedo(const Surface&m,float u,float t){return m.w?rgbLinear(v(sampleTex(m,u,t))):m.base;}
F float fract(float x){return x-floorf(x);}
F float van(UInt x){return __uint2float_rn(__brev(x))*2.3283064365386963e-10f;}
F float rnd(UInt n){return (float)(hash32(n)>>8)*5.9604644775390625e-8f;}
F V hemi(V n,float a,float b){
    float phi=2*PI*b,r=sqrtf(a);
    return local(n,r*cosf(phi),r*sinf(phi),sqrtf(1-a));
}
F V disk(V n,float a,float b,float r){
    float d=sqrtf(a)*r,p=2*PI*b;
    return local(n,cosf(p)*d,sinf(p)*d,0);
}
F V skyColor(V dir){
    float u=fract(.5f-(atan2f(dir.y,dir.x)+rt.sun.w)*(.5f/PI));
    float t=acosf(fmaxf(-1.f,fminf(1.f,dir.z)))/PI;
    float px=u*1024.f-.5f,py=t*512.f-.5f;
    int x=int(floorf(px)),y=int(floorf(py));px-=x;py-=y;
    int a=max(0,y)*1024,b=min(511,y+1)*1024;
    auto im=rt.skyMap;int x0=x&1023,x1=(x+1)&1023;
    V sky=lerp(lerp(v(im[a+x0]),v(im[a+x1]),px),lerp(v(im[b+x0]),v(im[b+x1]),px),py);
    return sky;
}
extern "C" __global__ void __miss__empty(){optixSetPayload_0(0);}
extern "C" __global__ void __closesthit__surface(){
    float2 uv=optixGetTriangleBarycentrics();
    optixSetPayload_0(optixGetPrimitiveIndex()+1);
    optixSetPayload_1(__float_as_uint(optixGetRayTmax()));
    optixSetPayload_2(__float_as_uint(uv.x));
    optixSetPayload_3(__float_as_uint(uv.y));
}
enum { PRIMARY=0, LIGHT=1, GATHER=2, INDIRECT=3, BEAM=4 };
extern "C" __global__ void __anyhit__alpha(){
    uint3 tri=rt.tri[optixGetPrimitiveIndex()];
    const Vertex &a=rt.vert[tri.x];
    const Surface &m=rt.materials[int(a.mat)];
    UInt mode=optixGetPayload_4(),flags=m.bits;
    if(mode){
        if((flags&1)||max3(m.emission)>0||((mode==LIGHT||mode==BEAM)&&(flags&16))){
            optixIgnoreIntersection();return;
        }
        if(flags&2){
           if(mode==BEAM){
             optixSetPayload_2(__float_as_uint(__uint_as_float(optixGetPayload_2())*.765f));
             optixIgnoreIntersection();return;
           }
           // k varies by ray, not by triangle sample order.
           if((hash32(optixGetPayload_3()+optixGetPrimitiveIndex())&255u)>67u){optixIgnoreIntersection();return;}
        }
    }
    if(flags&4){
        const Vertex &b=rt.vert[tri.y],&c=rt.vert[tri.z];
        float2 bc=optixGetTriangleBarycentrics();
        float i=1-bc.x-bc.y;
        float u=a.u*i+b.u*bc.x+c.u*bc.y;
        float t=a.v*i+b.v*bc.x+c.v*bc.y;
        if(sampleTex(m,u,t).w<((flags&512)?.28f:.36f)){optixIgnoreIntersection();return;}
    }
}
struct Hit {UInt id;float d,a,b;};
F Hit hit(V pos,V dir,UInt mode,UInt seed,float dist=180.f){
   UInt i=0,x=0,y=0,z=seed;
   optixTrace(rt.tree,pos,dir,.00024f,dist,0,255,OPTIX_RAY_FLAG_NONE,0,1,0,i,x,y,z,mode);
   Hit h={i,__uint_as_float(x),__uint_as_float(y),__uint_as_float(z)};return h;
}
F bool blocked(V pos,V dir,float dist,UInt seed){
   UInt i=1,x=0,y=0,z=seed,m=LIGHT;
   optixTrace(rt.tree,pos,dir,.00024f,dist,0,255,OPTIX_RAY_FLAG_TERMINATE_ON_FIRST_HIT | OPTIX_RAY_FLAG_DISABLE_CLOSESTHIT,0,1,0,i,x,y,z,m);
   return i!=0;
}
F float through(V p,V d,UInt seed){
   UInt i=1,x=0,y=__float_as_uint(1.f),z=seed,m=BEAM;
   optixTrace(rt.tree,p,d,.00024f,115.f,0,255,OPTIX_RAY_FLAG_TERMINATE_ON_FIRST_HIT | OPTIX_RAY_FLAG_DISABLE_CLOSESTHIT,0,1,0,i,x,y,z,m);
   return i?0.f:__uint_as_float(y);
}
F void materialAt(const Hit&h,uint3& tri,float&u,float&t,UInt& surface){
   tri=rt.tri[h.id-1];
   const auto &a=rt.vert[tri.x],&b=rt.vert[tri.y],&c=rt.vert[tri.z];
   surface=UInt(a.mat);
   u=a.u*(1-h.a-h.b)+b.u*h.a+c.u*h.b;
   t=a.v*(1-h.a-h.b)+b.v*h.a+c.v*h.b;
}
F Q weights(Q a,Q b,Q c,float x,float y){
    return q(v(a)*(1-x-y)+v(b)*x+v(c)*y,a.w*(1-x-y)+b.w*x+c.w*y);
}
F RayLight lightAt(const Hit& h,uint3 tri){
    const auto &a=rt.incoming[tri.x],&b=rt.incoming[tri.y],&c=rt.incoming[tri.z];
    RayLight j;
    j.sky=weights(a.sky,b.sky,c.sky,h.a,h.b);
    j.lamps=weights(a.lamps,b.lamps,c.lamps,h.a,h.b);
    return j;
}
F V keyLight(){return v(rt.solar)*(rt.solar.w/PI);}
F bool inside(V p){return p.x>-6.74f&&p.x<7.42f&&p.y>-.98f&&p.y<8.7f&&p.z>.32f&&p.z<7.3f;}
F float shadow(V p,V n,UInt &seed,int rays,bool leaf){
    float sum=0;
    V d=v(rt.sun);
    float cn=dot(d,n);
    if(cn<=0&&!leaf)return 0;
    for(int k=0;k<rays;++k){
        V wi=norm(d+disk(d,(k+.4f)/rays,rand01(seed),.0105f));
        if(!blocked(p,wi,110.f,seed))sum+=1.f;
    }
    return (leaf?.12f+.88f*fabsf(cn):sat(cn))*(sum/rays);
}
F V directSource(V p,V n,const Lamp& l,UInt&seed,int taps,bool soft){
    V delta=l.p-p;float dd=dot(delta,delta);
    if(dd>60.f||dd<.000001f||l.power/(dd+.01f)<.021f)return v(0);
    bool bulb=dot(l.axis,l.axis)<.1f;
    float dist=sqrtf(dd);V wi=delta/dist;
    float cosine=dot(n,wi);
    if(cosine<-.15f&&!soft)return v(0);
    float power=bulb?.25f:fmaxf(0,-dot(l.axis,wi));
    if(power<=0)return v(0);
    if(soft)cosine=.18f+.82f*fabsf(cosine);
    float factor=l.power*power/(PI*PI*fmaxf(dd+l.r*l.r*.55f,.025f));
    if(factor<.00012f)return v(0);
    int kmax=dist>l.r*18.f?1:taps;
    float x=0;
    for(int k=0;k<kmax;k++){
        V L=delta+disk(bulb?wi:l.axis,(k+.4f)/kmax,rand01(seed),l.r);
        V a=norm(L);float ci=soft?cosine:sat(dot(n,a));
        if(ci<=0)continue;
        if(!blocked(p,a,fmaxf(.001f,len(L)-.008f),seed))x+=ci;
    }
    return l.color*(x*factor/kmax);
}

extern "C" __global__ void __raygen__bake(){
    const UInt lane=optixGetLaunchIndex().x;
    const UInt j=lane+rt.offset;
    if(j>=rt.nv)return;
    const Vertex& a=rt.vert[j];const Surface& mat=rt.materials[UInt(a.mat)];
    V normal=norm(a.n);
    if(dot(normal,normal)<.5f)normal=v(0,0,1);
    bool soft=(mat.bits&(2|8|16))!=0;
    bool house=inside(a.p);
    const V p=a.p+normal*.00123f;
    int count=max(4,int(rt.quality)/(house?1:soft?9:5));
    if(mat.bits&1)count=2;
    UInt seed=hash32(j+rt.step*3307);
    float j1=rand01(seed),j2=rand01(seed);
    if(rt.step==0){
        V daylight=v(0),fixture=v(0);
        float occ=0;
        for(int i=0;i<count;i++){
           V wi=hemi(normal,(float(i)+j1)/count,fract(van(i)+j2));
           if(soft&&(i%3)==1)wi=-wi;
           Hit h=hit(p,wi,GATHER,seed+i);
           if(!h.id)daylight=daylight+skyColor(wi);else occ+=1.f/(1.f+12.f*sq(h.d));
        }
        daylight=daylight/float(count);
        float sun=shadow(p,normal,seed,house?6:2,soft);
        if(house||fabsf(p.x)<10.f&&fabsf(p.y)<11.f){
           for(int b=0;b<rt.nl;b++){
              const Lamp& l=rt.lamp[b];
              if(!house&&l.practical<.5f)continue;
              V L=directSource(p,normal,l,seed,house?min(12,2+count/16):1,soft);
              if(l.practical>.5f)fixture=fixture+safe(L,.4f);
              else daylight=daylight+L;
           }
        }
        rt.outgoing[lane]={q(daylight,sun),q(fixture,1.f-occ/count)};
    }else{
        const auto& base=rt.direct[lane];
        V daylight=v(0),fixture=v(0);
        if(rt.step>1&&!house)count=min(6,count);
        if(rt.step>2&&!house){rt.outgoing[lane]=rt.incoming[j];return;}
        for(int i=0;i<count;i++){
            V wi=hemi(normal,(i+j1)/count,fract(van(i)+j2));
            if(soft&&i%3==1)wi=-wi;
            Hit h=hit(p,wi,INDIRECT,seed+i);
            if(!h.id)continue;
            uint3 tri;UInt surface;float u,vv;
            materialAt(h,tri,u,vv,surface);
            const Surface&m=rt.materials[surface];
            const RayLight b=lightAt(h,tri);
            V reflectance=m.base*(1.f-.74f*m.metal);
            if(m.bits&8)reflectance=reflectance*.82f;
            daylight=daylight+reflectance*safe(v(b.sky)+keyLight()*b.sky.w,3.8f);
            fixture=fixture+reflectance*safe(v(b.lamps),1.85f);
        }
        float k=.94f/count;
        rt.outgoing[lane]={q(v(base.sky)+daylight*k,base.sky.w),q(v(base.lamps)+fixture*k,base.lamps.w)};
    }
}

struct Detail {
    V p,n,bare,color;float rough,metal,d,ao;
    UInt flags,matID; Surface m; RayLight li;
};
F Detail surface(V pos,V dir,const Hit&h){
    uint3 t;float u,uv;UInt id;materialAt(h,t,u,uv,id);
    const Vertex &a=rt.vert[t.x],&b=rt.vert[t.y],&c=rt.vert[t.z];
    Detail s;
    s.p=pos+dir*h.d;s.d=h.d;
    s.matID=id;s.m=rt.materials[id];s.flags=s.m.bits;
    V e1=b.p-a.p,e2=c.p-a.p;
    V flat=norm(cross(e1,e2));
    if(dot(flat,dir)>0)flat=-flat;
    s.bare=flat;
    s.n=norm(a.n*(1-h.a-h.b)+b.n*h.a+c.n*h.b);
    if(dot(s.n,dir)>0)s.n=-s.n;
    if(dot(s.n,s.n)<.25f)s.n=flat;
    s.color=albedo(s.m,u,uv);
    if((id==29||id==30)&&s.p.x<-.89f&&s.p.x>-1.18f&&s.p.y<.22f&&s.p.y>-1.42f&&s.p.z>.48f&&s.p.z<3.4f)s.color=s.color*v(.37f,.32f,.3f);
    if(id==213&&s.p.z<.17f)s.color=s.color*v(.83f,1.015f,.87f);
    s.rough=s.m.rough;s.metal=s.m.metal;
    if(s.m.w){
        Q N=sampleTex(s.m,u,uv,1);
        s.rough=N.z;s.metal=N.w;
        float det=(b.u-a.u)*(c.v-a.v)-(c.u-a.u)*(b.v-a.v);
        if(fabsf(det)>1.e-12f){
            float sign=det>0?1.f:-1.f;
            V t=norm((e1*(c.v-a.v)-e2*(b.v-a.v))*sign);
            V bdir=norm((e2*(b.u-a.u)-e1*(c.u-a.u))*sign);
            t=norm(t-s.n*dot(s.n,t));bdir=norm(bdir-s.n*dot(s.n,bdir));
            float x=N.x*2-1.f,y=N.y*2-1.f,z=sqrtf(fmaxf(.09f,1.f-x*x-y*y));
            float gain=(s.flags&32)?.75f:.76f;
            s.n=norm(s.n*z+(t*x+bdir*y)*gain);
        }
    }
    if(id==56){
       s.color=s.color*1.52f+v(.018f,.0118f,.0071f);
       s.rough=fminf(.56f,fmaxf(.36f,s.rough*1.38f+.148f));
    }
    s.li=lightAt(h,t);s.ao=sat(s.li.lamps.w);
    s.rough=fmaxf(.035f,s.rough);
    return s;
}
F float fifth(float f){return f*f*f*f*f;}
F V skyVisible(V d){
    V c=skyColor(d);float l=dot(d,v(rt.sun));
    float x=sat(l),disc=sat((x-.999978f)/.000015f);
    float glow=.285f*powf(x,128.f)+.87f*powf(x,2260.f)+15.f*disc*disc*(3.f-2.f*disc);
    return c+keyLight()*glow;
}
F V fresnel(V f,float ndv){return f+(v(1)-f)*fifth(1-sat(ndv));}
F float sunVisible(V p, V n,UInt&seed){
    if(dot(n,v(rt.sun))<-.11f)return 0;
    const bool moving=(rt.cam.mode&1)!=0;
    V wi=norm(v(rt.sun)+disk(v(rt.sun),rand01(seed),rand01(seed),moving?.0028f:.0098f));
    return through(p,wi,seed);
}
F V irradiance(Detail&s,V dir){
    V softLight=v(s.li.sky)+v(s.li.lamps)*rt.cam.lamp*.83f;
    const bool house=inside(s.p);
    // Soft ambient fill for the paths past the final cached diffuse order.
    V fill=(house?v(.011f,.0098f,.0088f):v(.091f,.108f,.142f))*(.25f+s.ao*.75f);
    if(s.matID==54)return safe(softLight+fill,.494f)*.66f+v(.114f,.104f,.086f)*((.68f+.32f*fabsf(dot(s.n,v(.51f,.79f,.22f))))*(.6f+s.ao*.61f));
    if(s.flags&2)return softLight*.21f+v(.231f,.209f,.186f)*(.68f+.45f*fabsf(dot(s.n,v(.27f,.86f,.27f))))+keyLight()*s.li.sky.w*.19f;
    if(s.flags&8){
        if(s.flags&512)return softLight+v(.139f,.168f,.159f)*(.75f+.57f*s.ao);
        return softLight+v(.065f,.072f,.053f)*(.76f+s.ao);
    }
    if(s.flags&16)return (softLight*.72f+v(.107f,.092f,.078f))*fminf(1.13f,.43f+s.ao);
    return softLight+fill;
}
F V fastOutgoing(Detail&s,V dir){
    return s.color*(irradiance(s,dir)+keyLight()*(s.li.sky.w*rt.cam.sun))*(1.f-s.metal*.45f)+s.m.emission*rt.cam.lamp;
}
F V specRay(Detail&s,V dir,UInt&seed){
    V r=reflect3(dir,s.n);
    float spread=sq(s.rough)*((rt.cam.mode&1)?.23f:.94f);
    float a=rand01(seed),t=rand01(seed);
    r=norm(r+disk(r,a,t,spread*1.55f));
    if(dot(r,s.bare)<.001f)r=norm(r-s.bare*(1.1f*dot(r,s.bare)-.01f));
    V start=s.p+s.bare*.00061f;
    Hit h=hit(start,r,INDIRECT,seed);
    if(!h.id)return skyVisible(r);
    Detail other=surface(start,r,h);
    V wo=fastOutgoing(other,r);
    if(other.flags&128)return other.color*.14f;
    if(other.metal>.78f)wo=wo+other.color*(.08f+.26f*fabsf(other.n.z));
    return safe(wo,(s.flags&128)?8.f:1.72f);
}
F V shade(Detail&s,V dir,UInt&seed,bool secondary,bool moving){
    const auto &m=s.m;
    V p=s.p+s.bare*.00078f;
    float ndv=sat(dot(s.n,-dir));
    V diffuse=irradiance(s,dir);
    if(((s.matID>=206&&s.matID<=212)||s.matID==263)&&s.p.z<.055f&&s.p.z>-.17f&&s.p.y< -9.55f)diffuse=lerp(diffuse,v(.274f,.306f,.344f)*(.40f+.60f*s.ao),.20f);
    if(s.matID==262||s.matID==263)diffuse=diffuse+v(.052f,.058f,.074f);
    V sun=v(rt.sun);
    float ndl=sat(dot(s.n,sun));
    bool leaf=s.flags&8;
    if(leaf)ndl=.14f+.75f*fabsf(dot(s.n,sun));
    float vis=(ndl>.001f&&rt.cam.sun>.001f)?sunVisible(p,leaf?sun:s.n,seed):0;
    float occlusion=1.f;
    // A short secondary path resolves feet, folded textiles and joints below the GI grid.
    if(!secondary&&!leaf&&!(s.flags&3)&&!moving){
        V wi=hemi(s.n,rand01(seed),rand01(seed));
        if(dot(wi,s.bare)>.02f){
            const Hit near=hit(p,wi,INDIRECT,seed,.285f);
            if(near.id){
                occlusion=1.f-.43f/(1+sq(near.d*15));
                Detail o=surface(p,wi,near);
                V bounce=fastOutgoing(o,wi);
                diffuse=diffuse*.90f+safe(bounce,.9f)*.10f;
            }
        }
    }
    V key=keyLight()*rt.cam.sun*vis;
    if(s.flags&2)key=key*.155f;
    if(s.matID==54)key=key*.35f;
    V f0=lerp(v(.04f+.019f*m.coat),s.color,s.metal);
    V materialF=leaf?v(.019f)+fresnel(f0,ndv)*.054f:fresnel(f0,ndv);
    if(s.flags&32)materialF=materialF*.47f;
    float rough=s.rough;
    V refWeight=materialF*(1-.91f*rough*rough);if(s.flags&2)refWeight=v(.027f);
    V result=s.color*(diffuse*occlusion+key*ndl)*(1-s.metal)*(v(1)-materialF*.52f);
    // Analytic GGX highlight of the distant solar disc.
    if(vis>0&&ndl>0&&ndv>0&&!(s.flags&2)&&!leaf){
        V h=norm(sun-dir);
        float nl=sat(dot(s.n,h));float d=sq(sq(fmaxf(.13f,rough)));
        float k=sq(rough+1)*.125f;
        float g=ndl/((ndv*(1-k)+k)*(ndl*(1-k)+k)*4);
        V term=fresnel(f0,sat(dot(sun,h)))*(d*g/sq(nl*nl*(d-1)+1));
        result=result+key*safe(term,(s.flags&32)?.05f:5.f)*((s.flags&32)?.17f:1.f);
    }
    if(!secondary&&((rough<.52f&&!(s.flags&8))||s.metal>.32f||m.coat>.18f)){
        V refl=specRay(s,dir,seed);
        if(rough>.25f&&s.metal<.2f)refl=lerp(refl,diffuse,(rough-.25f)*1.25f);
        if(moving&&rough>.28f&&s.metal<.2f)refl=lerp(refl,diffuse,.38f);
        result=result+refl*refWeight;
        if(s.metal>.25f){
          V r=reflect3(dir,s.n);
          // Pinpoint reflections of the actual fixtures.
          for(int l=0;l<rt.nl;l++){
             Lamp lamp=rt.lamp[l];
             if(lamp.practical<.5f||rt.cam.lamp<.01f)continue;
             V delta=lamp.p-p;
             float ds=dot(delta,delta);
             if(ds>25.f||ds<.0001f)continue;
             V wi=delta*rsqrtf(ds);
             float a=sat(dot(wi,r)),sz=sq(rough)*.3f+lamp.r*rsqrtf(ds);
             float g=(1-a)/(sz*sz+.0001f);
             if(g<4.f&&!blocked(p,wi,fmaxf(.001f,sqrtf(ds)-lamp.r-.01f),seed))
                result=result+lamp.color*refWeight*(rt.cam.lamp*lamp.power*.035f*expf(-g)/(ds+.32f));
          }
        }
    }else result=result+refWeight*diffuse;
    if(m.sheen>.05f)result=result+diffuse*(m.sheen*sq(1-ndv)*.45f);
    if((s.flags&16)&&s.p.z<3.37f&&s.p.z>1.89f&&s.p.y>4.7f&&s.p.y<6.28f&&s.p.x>3.3f&&s.p.x<4.56f) result=result+s.color*v(.42f,.24f,.11f)*rt.cam.lamp;
    if(s.metal>.6f&&!(s.flags&128))result=result*.72f;
    if(s.flags&512){
        result=result*(.81f+.21f*sat(s.bare.z*.5f+.5f));
        result=result+s.color*key*(.024f+.27f*powf(sat(dot(dir,sun)),3.f))*ndl;
    }
    return result+m.emission*rt.cam.lamp;
}
F V radiance(V eye,V dir,UInt&seed,float&depth,bool moving){
    V total=v(0),weight=v(1);depth=180.f;
    V pos=eye;
    for(int k=0;k<12;k++){
        Hit h=hit(pos,dir,PRIMARY,seed);
        if(!h.id){total=total+weight*skyVisible(dir);break;}
        if(k==0)depth=h.d;
        Detail s=surface(pos,dir,h);
        if(s.flags&1){
           float fr=.037f+.963f*fifth(1-fabsf(dot(dir,s.n)));
           bool window=s.flags&64;
           if(!window||k==0){
              V refl=specRay(s,dir,seed);
              total=total+weight*refl*(fr*(window?.56f:.92f));
           }
           if(!window&&s.m.trans>.2f){
              float c=dot(-dir,s.n);
              float eta=.75f;
              V d=dir*eta+s.n*(eta*c-sqrtf(fmaxf(.001f,1-eta*eta*(1-c*c))));
              dir=norm(lerp(dir,d,.67f)+disk(dir,rand01(seed),rand01(seed),s.rough*.19f));
           }
           weight=weight*(window?v(.993f):lerp(v(1),s.color,.15f)*(1-fr));
           pos=s.p+dir*.00048f;
           continue;
        }
        V col=shade(s,dir,seed,false,moving);
        if(!inside(s.p)&&h.d>16.f)col=lerp(col,v(.52f,.68f,.91f),1.f-expf(-.00143f*(h.d-16.f)));
        if(s.flags&2){
           float opacity=fminf(.72f,.35f+s.m.alpha*.34f+.26f*sq(1-fabsf(dot(dir,s.n))));
           total=total+weight*col*opacity;
           weight=weight*(1-opacity);pos=s.p+dir*.0004f;
           if(max3(weight)<.02f)break;
        }else{total=total+weight*col;break;}
    }
    return safe(total,48.f);
}

F float curveAgx(float a){
   float x=sat((log2f(fmaxf(a,1.e-7f))+12.47393f)/16.5f);
   float t=x*x;
   float z=15.5f*t*t*t-40.14f*t*t*x+31.96f*t*t-6.868f*t*x+.4298f*t+.1191f*x-.00232f;
   return sat((z-.49f)*1.135f+.49f);
}
F V display(V rgb){
    V a=v(dot(rgb,v(.842479f,.078434f,.079223f)),dot(rgb,v(.042328f,.878469f,.079166f)),dot(rgb,v(.042375f,.078434f,.879142f)));
    a=v(curveAgx(a.x),curveAgx(a.y),curveAgx(a.z));
    a=v(dot(a,v(1.196879f,-.09802f,-.099029f)),dot(a,v(-.052896f,1.1519f,-.09896f)),dot(a,v(-.052969f,-.09804f,1.15107f)));
    return clamp3(lerp(v(dot(a,v(.213f,.715f,.072f))),a,1.058f));
}
F V reproject(V c,float d,V ray){
    const Camera& last=rt.prev;
    if(last.w!=rt.cam.w||last.h!=rt.cam.h||last.lamp!=rt.cam.lamp||d>90.f)return c;
    V off=rt.cam.eye+ray*d-last.eye;
    float z=dot(off,last.forward);
    if(z<.04f)return c;
    float u=dot(off,last.right)/(z*dot(last.right,last.right));
    float t=dot(off,last.up)/(z*dot(last.up,last.up));
    int x=int((u*.5f+.5f)*last.w),y=int((.5f-.5f*(t-last.bias))*last.h);
    if(x<0||y<0||x>=int(last.w)||y>=int(last.h))return c;
    Q prev=rt.previous[x+last.w*y];
    if(fabsf(prev.w-len(off))>.009f+d*.006f)return c;
    V delta=v(prev)-c;
    float g=.26f+.44f*sat(1.f-len(delta)*2.6f);
    return c+delta*g;
}
extern "C" __global__ void __raygen__view(){
    uint3 px=optixGetLaunchIndex();
    const Camera &c=rt.cam;
    UInt i=px.x+px.y*c.w;
    V total=v(0),ray=v(0);float depth=0;
    bool moving=(c.mode&1)!=0;
    for(UInt j=0;j<c.samples;j++){
        UInt k=j+c.base;
        UInt seed=hash32((i+19)*1811u^hash32(k+c.seed*19));
        float jx=moving?.5f:fract(k*.754877666f+rnd(i*131+7));
        float jy=moving?.5f:fract(k*.569840291f+rnd(i*179+2));
        float x=2*(px.x+jx)/c.w-1,y=1-2*(px.y+jy)/c.h+c.bias;
        ray=norm(c.forward+c.right*x+c.up*y);
        V col=radiance(c.eye,ray,seed,depth,moving);
        total=total+col;
    }
    V color=total/c.samples;
    if(moving&&c.mode&2)color=reproject(color,depth,ray);
    if(!moving&&c.base>0)color=lerp(v(rt.previous[i]),color,float(c.samples)/(c.samples+c.base));
    rt.film[i]=q(color,depth);
    V a=display(color*exp2f(c.exposure));
    float noise=rnd(i)*.8f+.1f;
    rt.pixels[3*i]=static_cast<unsigned char>(a.x*255+noise);
    rt.pixels[3*i+1]=static_cast<unsigned char>(a.y*255+noise);
    rt.pixels[3*i+2]=static_cast<unsigned char>(a.z*255+noise);
}