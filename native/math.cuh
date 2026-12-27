#pragma once
#define F __device__ __forceinline__
using V = float3;
using Q = float4;
constexpr float PI=3.14159265359f;
F V v(float x,float y,float z){return make_float3(x,y,z);}
F V v(float x){return v(x,x,x);}
F V v(Q a){return v(a.x,a.y,a.z);}
F Q q(V a,float w){return make_float4(a.x,a.y,a.z,w);}
F V operator+(V a,V b){return v(a.x+b.x,a.y+b.y,a.z+b.z);}
F V operator-(V a,V b){return v(a.x-b.x,a.y-b.y,a.z-b.z);}
F V operator-(V a){return v(-a.x,-a.y,-a.z);}
F V operator*(V a,float b){return v(a.x*b,a.y*b,a.z*b);}
F V operator*(V a,V b){return v(a.x*b.x,a.y*b.y,a.z*b.z);}
F V operator/(V a,float b){return a*(1.f/b);}
F float dot(V a,V b){return a.x*b.x+a.y*b.y+a.z*b.z;}
F V cross(V a,V b){return v(a.y*b.z-a.z*b.y,a.z*b.x-a.x*b.z,a.x*b.y-a.y*b.x);}
F float len(V d){return sqrtf(dot(d,d));}
F V norm(V d){return d*rsqrtf(fmaxf(1.e-20f,dot(d,d)));}
F V lerp(V a,V b,float t){return a+(b-a)*t;}
F float sat(float t){return fmaxf(0.f,fminf(1.f,t));}
F V clamp3(V a){return v(sat(a.x),sat(a.y),sat(a.z));}
F float max3(V a){return fmaxf(a.x,fmaxf(a.y,a.z));}
F float sq(float x){return x*x;}
F V perpendicular(V a){return norm(cross(a,fabsf(a.y)>.95f?v(1,0,0):v(0,1,0)));}
F UInt hash32(UInt x){
    x^=x>>16;x*=0x7feb352du;x^=x>>15;x*=0x846ca68bu;x^=x>>16;return x;
}
F float rand01(UInt& seed){seed=1664525*seed+1013904223;return float(seed>>8)*5.9604644775e-8f;}
F V local(V n,float x,float y,float z){V a=perpendicular(n);return a*x+cross(n,a)*y+n*z;}
F V sampleCosine(V n,UInt& seed){
    float phi=2*PI*rand01(seed),h=rand01(seed),r=sqrtf(h);
    return local(n,r*cosf(phi),r*sinf(phi),sqrtf(1.f-h));
}
F float linear(float s){return s*(s*(s*.305306f+.682171f)+.012523f);}
F float srgb(float x){return x<.0031308f?12.92f*x:1.055f*powf(x,1.f/2.4f)-.055f;}
