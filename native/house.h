#pragma once
using UInt=unsigned;
struct Vertex { float3 p,n; float u,v,mat; };
struct Surface { float3 base;float rough;float3 emission;float metal;float alpha,trans,sheen,coat;UInt bits,index,w,layer; };
struct Lamp {float3 p;float r;float3 axis;float practical;float3 color;float power;};
struct RayLight {float4 sky,lamps;};
struct Camera {
   UInt w,h,serial,samples;
   float3 eye;float exposure;
   float3 forward;float lamp;
   float3 right;float sun;
   float3 up;float bias;
   UInt mode,base,seed,reserved;
};
struct Scene {
   unsigned long long tree;
   UInt nv,nf,nm,nl;
   Vertex *vert; uint3 *tri;
   Surface *materials;
   Lamp *lamp;
   UInt *tex;
   float4 *skyMap;
   float4 sun,solar;
   RayLight *incoming,*outgoing,*direct;
   UInt step,offset,quality,limit;
   Camera cam,prev;
   float4 *previous,*film;
   unsigned char *pixels;
};
