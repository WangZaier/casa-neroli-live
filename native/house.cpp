// Casa Neroli / static metre scene. Single-GAS OptiX path + JPEG in device memory.
// Windows/CUDA device setup adapted from the user's coco-modeler native/rt.
#include <stdio.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <math.h>
#include <fcntl.h>
#include <io.h>
#include <cuda.h>
#include <vector_types.h>
#include <optix.h>
#include <optix_function_table_definition.h>
#include <optix_stubs.h>
#include "house.h"
static_assert(sizeof(Vertex)==36 && sizeof(Camera)==96 && sizeof(Surface)==64 && sizeof(Lamp)==48 && sizeof(RayLight)==32);
static Scene scene={};
static CUcontext context;
static OptixDeviceContext optix;
static OptixPipeline pipeline;
static OptixShaderBindingTable sbt[2];
static CUdeviceptr args,rtree;
static void die(const char *what,int line,int err=0){
 fprintf(stderr,"FAIL %d %s (%d)\n",line,what,err);exit(2);
}
#define CHECK(x) do{if(!(x))die(#x,__LINE__);}while(0)
#define C(x) do{CUresult res=(x);if(res!=CUDA_SUCCESS){const char *msg="CUDA";cuGetErrorString(res,&msg);die(msg,__LINE__,res);}}while(0)
#define O(x) do{OptixResult res=(x);if(res!=OPTIX_SUCCESS)die(optixGetErrorName(res),__LINE__,res);}while(0)
#define J(x) do{int result=(int)(x);if(result)die(#x,__LINE__,result);}while(0)
static CUdeviceptr gpu(size_t bytes){CUdeviceptr a=0;if(bytes)C(cuMemAlloc(&a,bytes));return a;}
static void release(CUdeviceptr ptr){if(ptr)C(cuMemFree(ptr));}
template <class T> static T* deviceArray(size_t n){return (T*)gpu(n*sizeof(T));}
static FILE* file(const char *path,const char *mode="rb"){FILE*f=fopen(path,mode);if(!f)die(path,__LINE__);return f;}
static size_t sizeOf(const char* name){
 FILE*f=file(name);_fseeki64(f,0,SEEK_END);auto s=_ftelli64(f);fclose(f);return s;
}
static unsigned char staging[4<<20];
template <class T> static T* load(FILE *f,size_t count){
 size_t bytes=sizeof(T)*count;auto p=gpu(bytes);
 for(size_t i=0;i<bytes;i+=sizeof(staging)){
   size_t b=bytes-i>sizeof(staging)?sizeof(staging):bytes-i;
   CHECK(fread(staging,1,b,f)==b);C(cuMemcpyHtoD(p+i,staging,b));
 }
 return (T*)p;
}
template <class T> static T* load(const char *fileName,size_t count){
 CHECK(sizeOf(fileName)==sizeof(T)*count);FILE*f=file(fileName);T*p=load<T>(f,count);fclose(f);return p;
}
static void dump(const char *fileName,void *ptr,size_t n){
 FILE*f=file(fileName,"wb");
 for(size_t i=0;i<n;i+=sizeof(staging)){
   size_t b=n-i>sizeof(staging)?sizeof(staging):n-i;
   C(cuMemcpyDtoH(staging,(CUdeviceptr)ptr+i,b));CHECK(fwrite(staging,1,b,f)==b);
 }
 CHECK(!fclose(f));
}
static void logCallback(unsigned int level,const char *tag,const char* msg,void*){if(level<3)fprintf(stderr,"OptiX %s: %s\n",tag,msg);}
static void init(){
 C(cuInit(0));int n=0,best=0;CUdevice dev=0;C(cuDeviceGetCount(&n));
 for(int i=0;i<n;i++){
   CUdevice d;int sm=0,maj=0,min=0;C(cuDeviceGet(&d,i));
   C(cuDeviceGetAttribute(&sm,CU_DEVICE_ATTRIBUTE_MULTIPROCESSOR_COUNT,d));
   C(cuDeviceGetAttribute(&maj,CU_DEVICE_ATTRIBUTE_COMPUTE_CAPABILITY_MAJOR,d));
   C(cuDeviceGetAttribute(&min,CU_DEVICE_ATTRIBUTE_COMPUTE_CAPABILITY_MINOR,d));
   if(sm>best&&maj*10+min>=86){dev=d;best=sm;}
 }
 CHECK(best);
 C(cuDevicePrimaryCtxRetain(&context,dev));C(cuCtxSetCurrent(context));O(optixInit());
 OptixDeviceContextOptions o={};o.logCallbackFunction=logCallback;o.logCallbackLevel=2;
 O(optixDeviceContextCreate(context,&o,&optix));
 char name[180];C(cuDeviceGetName(name,179,dev));
 fprintf(stderr,"DEVICE %s\n",name);
}
static void programs(){
 size_t n=sizeOf(".build/trace.ptx");
 char*code=(char*)malloc(n+1);FILE*f=file(".build/trace.ptx");CHECK(fread(code,1,n,f)==n);code[n]=0;fclose(f);
 OptixModuleCompileOptions mc={};mc.optLevel=OPTIX_COMPILE_OPTIMIZATION_LEVEL_3;mc.debugLevel=OPTIX_COMPILE_DEBUG_LEVEL_NONE;
 OptixPipelineCompileOptions pc={};pc.traversableGraphFlags=OPTIX_TRAVERSABLE_GRAPH_FLAG_ALLOW_SINGLE_GAS;
 pc.numPayloadValues=5;pc.numAttributeValues=2;pc.pipelineLaunchParamsVariableName="rt";
 pc.usesPrimitiveTypeFlags=OPTIX_PRIMITIVE_TYPE_FLAGS_TRIANGLE;
 OptixModule m;O(optixModuleCreate(optix,&mc,&pc,code,n,nullptr,nullptr,&m));free(code);
 OptixProgramGroupDesc g[4]={};
 g[0].kind=g[1].kind=OPTIX_PROGRAM_GROUP_KIND_RAYGEN;
 g[0].raygen.module=g[1].raygen.module=m;
 g[0].raygen.entryFunctionName="__raygen__bake";g[1].raygen.entryFunctionName="__raygen__view";
 g[2].kind=OPTIX_PROGRAM_GROUP_KIND_MISS;g[2].miss.module=m;g[2].miss.entryFunctionName="__miss__empty";
 g[3].kind=OPTIX_PROGRAM_GROUP_KIND_HITGROUP;
 g[3].hitgroup.moduleCH=m;g[3].hitgroup.entryFunctionNameCH="__closesthit__surface";
 g[3].hitgroup.moduleAH=m;g[3].hitgroup.entryFunctionNameAH="__anyhit__alpha";
 OptixProgramGroup pg[4]={};OptixProgramGroupOptions options={};O(optixProgramGroupCreate(optix,g,4,&options,nullptr,nullptr,pg));
 OptixPipelineLinkOptions lp={};lp.maxTraceDepth=1;
 O(optixPipelineCreate(optix,&pc,&lp,pg,4,nullptr,nullptr,&pipeline));
 UInt gen=0,ch=0,ah=0;
 for(auto v:pg){OptixStackSizes s={};O(optixProgramGroupGetStackSize(v,&s,pipeline));if(s.cssRG>gen)gen=s.cssRG;if(s.cssCH>ch)ch=s.cssCH;if(s.cssAH>ah)ah=s.cssAH;}
 O(optixPipelineSetStackSize(pipeline,0,0,gen+(ch>ah?ch:ah)+64,1));
 constexpr int stride=OPTIX_SBT_RECORD_HEADER_SIZE;
 alignas(OPTIX_SBT_RECORD_ALIGNMENT) unsigned char hdr[5][stride]={};
 for(int i=0;i<5;i++)O(optixSbtRecordPackHeader(pg[i>3?3:i],hdr[i]));
 auto tbl=gpu(sizeof(hdr));C(cuMemcpyHtoD(tbl,hdr,sizeof(hdr)));
 for(int i=0;i<2;i++){
   auto &b=sbt[i];b.raygenRecord=tbl+i*stride;b.missRecordBase=tbl+stride*2;b.missRecordCount=1;b.missRecordStrideInBytes=stride;
   b.hitgroupRecordBase=tbl+stride*3;b.hitgroupRecordCount=2;b.hitgroupRecordStrideInBytes=stride;
 }
 args=gpu(sizeof(Scene));
}
static void loadHouse(bool baking){
 auto &p=scene;
 p.nv=sizeOf("assets/verts.bin")/sizeof(Vertex);p.nf=sizeOf("assets/tris.bin")/sizeof(uint3);
 CHECK(p.nv>0&&p.nv<=30000000&&p.nf>0&&p.nf<=40000000);
 FILE*f=file("assets/materials.bin");UInt head[4];CHECK(fread(head,sizeof(UInt),4,f)==4);
 p.nm=head[0];p.nl=head[1];CHECK(p.nm<65536&&p.nl<2000);
 CHECK(fread(&p.sun,16,1,f)==1);CHECK(fread(&p.solar,16,1,f)==1);
 p.materials=load<Surface>(f,p.nm);p.lamp=load<Lamp>(f,p.nl);fclose(f);
 p.vert=load<Vertex>("assets/verts.bin",p.nv);p.tri=load<uint3>("assets/tris.bin",p.nf);
 if(baking){
   // Indirect rays use albedo averages. Only the opacity tests in any-hit
   // require textures during the bake. Retain the full alpha resolution.
   auto mat=(Surface*)malloc(p.nm*sizeof(Surface));CHECK(mat);
   C(cuMemcpyDtoH(mat,(CUdeviceptr)p.materials,p.nm*sizeof(Surface)));
   size_t pixels=0;
   for(UInt i=0;i<p.nm;i++)if(mat[i].bits&4)pixels+=mat[i].w*mat[i].w;
   p.tex=deviceArray<UInt>(pixels);
   FILE*src=file("assets/textures.bin"); size_t next=0;
   for(UInt i=0;i<p.nm;i++){
      auto&m=mat[i];
      if(!(m.bits&4)){m.w=0;m.index=0;continue;}
      size_t cnt=size_t(m.w)*m.w;
      CHECK(size_t(m.index)+cnt<=head[2]);
      CHECK(!_fseeki64(src,int64_t(m.index)*4,SEEK_SET));
      m.index=UInt(next);
      while(cnt){
         const size_t len=cnt<sizeof(staging)/4?cnt:sizeof(staging)/4;
         CHECK(fread(staging,4,len,src)==len);
         C(cuMemcpyHtoD((CUdeviceptr)(p.tex+next),staging,4*len));
         next+=len;cnt-=len;
      }
   }
   fclose(src);CHECK(next==pixels);
   C(cuMemcpyHtoD((CUdeviceptr)p.materials,mat,p.nm*sizeof(Surface)));
   free(mat);
   fprintf(stderr,"MASKS %.1f MiB\n",4.*pixels/1048576.);
 }else p.tex=load<UInt>("assets/textures.bin",head[2]);
 p.skyMap=load<float4>("assets/sky.bin",1024*512);
 OptixBuildInput bi={};bi.type=OPTIX_BUILD_INPUT_TYPE_TRIANGLES;
 CUdeviceptr v=(CUdeviceptr)p.vert;auto &a=bi.triangleArray;
 a.vertexFormat=OPTIX_VERTEX_FORMAT_FLOAT3;a.vertexStrideInBytes=sizeof(Vertex);
 a.vertexBuffers=&v;a.numVertices=p.nv;a.indexFormat=OPTIX_INDICES_FORMAT_UNSIGNED_INT3;a.indexStrideInBytes=12;
 a.indexBuffer=(CUdeviceptr)p.tri;a.numIndexTriplets=p.nf;
 UInt flags[]={OPTIX_GEOMETRY_FLAG_DISABLE_ANYHIT,OPTIX_GEOMETRY_FLAG_NONE};
 a.flags=flags;a.numSbtRecords=2;
 a.sbtIndexOffsetBuffer=(CUdeviceptr)load<unsigned char>("assets/coverage.bin",p.nf);
 a.sbtIndexOffsetSizeInBytes=a.sbtIndexOffsetStrideInBytes=1;
 OptixAccelBuildOptions ao={};ao.buildFlags=OPTIX_BUILD_FLAG_PREFER_FAST_TRACE|OPTIX_BUILD_FLAG_ALLOW_COMPACTION;
 ao.operation=OPTIX_BUILD_OPERATION_BUILD;
 OptixAccelBufferSizes sizes={};O(optixAccelComputeMemoryUsage(optix,&ao,&bi,1,&sizes));
 CUdeviceptr tmp=gpu(sizes.tempSizeInBytes);rtree=gpu(sizes.outputSizeInBytes);
 OptixAccelEmitDesc ed={};ed.type=OPTIX_PROPERTY_TYPE_COMPACTED_SIZE;ed.result=gpu(8);
 O(optixAccelBuild(optix,0,&ao,&bi,1,tmp,sizes.tempSizeInBytes,rtree,sizes.outputSizeInBytes,&p.tree,&ed,1));
 size_t compact;C(cuMemcpyDtoH(&compact,ed.result,8));release(ed.result);release(tmp);release(a.sbtIndexOffsetBuffer);
 if(compact<sizes.outputSizeInBytes){
   auto opt=gpu(compact);
   O(optixAccelCompact(optix,0,p.tree,opt,compact,&p.tree));C(cuCtxSynchronize());release(rtree);rtree=opt;
 }
 fprintf(stderr,"SCENE %u %u %u %u gas %.1f MiB\n",p.nv,p.nf,p.nm,p.nl,(double)compact/1048576.);
}
static void launch(int pass,int w,int h){
 C(cuMemcpyHtoD(args,&scene,sizeof(scene)));
 O(optixLaunch(pipeline,0,args,sizeof(scene),&sbt[pass],w,h,1));
 C(cuCtxSynchronize());
}
// Keep only the random-access incident field on the card. Direct and updated
// irradiance are read/written in contiguous batches. A completed order is a
// usable result even if a later bounce cannot finish on a busy workstation.
static void bake(int quality,int passes){
 auto&p=scene; p.quality=quality;
 const UInt block=32768;
 const size_t bytes=size_t(p.nv)*sizeof(RayLight);
 RayLight *direct=(RayLight*)malloc(bytes),*bounced=(RayLight*)malloc(bytes);
 CHECK(direct&&bounced);
 p.direct=deviceArray<RayLight>(block);p.outgoing=deviceArray<RayLight>(block);
 p.incoming=nullptr;
 for(int k=0;k<=passes;k++){
    p.step=k;
    if(k==1)p.incoming=deviceArray<RayLight>(p.nv);
    RayLight *dest=k?bounced:direct;
    if(k)C(cuMemcpyHtoD((CUdeviceptr)p.incoming,k==1?direct:bounced,bytes));
    clock_t start=clock();
    for(UInt j=0;j<p.nv;j+=block){
       p.offset=j;p.limit=p.nv-j>block?block:p.nv-j;
       const size_t len=size_t(p.limit)*sizeof(RayLight);
       if(k)C(cuMemcpyHtoD((CUdeviceptr)p.direct,direct+j,len));
       launch(0,p.limit,1);
       C(cuMemcpyDtoH(dest+j,(CUdeviceptr)p.outgoing,len));
       if(j%(block*12)==0)fprintf(stderr,"PASS %d %u / %u %.1fs\n",k,j,p.nv,(clock()-start)/(double)CLOCKS_PER_SEC);
    }
    FILE*out=file("out/irradiance.bin","wb");
    CHECK(fwrite(dest,1,bytes,out)==bytes);CHECK(!fclose(out));
    fprintf(stderr,"PASS %d done %.1fs\n",k,(clock()-start)/(double)CLOCKS_PER_SEC);
 }
 free(direct);free(bounced);
 fprintf(stderr,"BAKED\n");
}
// nvJPEG GPU encoder, dynamically linked against the installed Windows CUDA toolkit.
// These are just the C signatures used here, avoiding a CUDA runtime dependency in host code.
extern "C" {
 struct JpegImage{unsigned char *channel[4];size_t pitch[4];};
 int nvjpegCreateSimple(void**);
 int nvjpegEncoderStateCreate(void*,void**,void*);
 int nvjpegEncoderParamsCreate(void*,void**,void*);
 int nvjpegEncoderParamsSetQuality(void*,int,void*);
 int nvjpegEncoderParamsSetSamplingFactors(void*,int,void*);
 int nvjpegEncodeImage(void*,void*,void*,const JpegImage*,int,int,int,void*);
 int nvjpegEncodeRetrieveBitstream(void*,void*,unsigned char*,size_t*,void*);
}
static void serve(){
 auto&p=scene;
 p.incoming=load<RayLight>("assets/illumination.bin",p.nv);
 void*jpg=nullptr,*encoder=nullptr,*par=nullptr;
 J(nvjpegCreateSimple(&jpg));J(nvjpegEncoderStateCreate(jpg,&encoder,0));J(nvjpegEncoderParamsCreate(jpg,&par,0));
 J(nvjpegEncoderParamsSetSamplingFactors(par,0,0));
 size_t cap=0;
 unsigned char*data=nullptr;int quality=0;
 fprintf(stderr,"READY\n");
 while(fread(&p.cam,1,sizeof(Camera),stdin)==sizeof(Camera)){
   auto&c=p.cam;size_t n=(size_t)c.w*c.h;
   CHECK(c.w>=16&&c.h>=16&&c.w<=4096&&c.h<=4096&&n<=9600000&&c.samples>0&&c.samples<=12);
   if(n>cap){
      release((CUdeviceptr)p.film);release((CUdeviceptr)p.previous);release((CUdeviceptr)p.pixels);
      cap=n;p.film=deviceArray<float4>(n);p.previous=deviceArray<float4>(n);p.pixels=deviceArray<unsigned char>(n*3);
      if(data)free(data);data=(unsigned char*)malloc(n*5+1048576);
      C(cuMemsetD8((CUdeviceptr)p.previous,0,n*16));p.prev={};
   }
   if(c.w!=p.prev.w||c.h!=p.prev.h)c.base=0;
   const bool moving=(c.mode&1);
   int need=moving?92:97;if(need!=quality){J(nvjpegEncoderParamsSetQuality(par,need,0));quality=need;}
   launch(1,c.w,c.h);
   JpegImage image={};image.pitch[0]=c.w*3;image.channel[0]=p.pixels;
   J(nvjpegEncodeImage(jpg,encoder,par,&image,5,c.w,c.h,0));
   size_t bytes=cap*5+1048576;
   J(nvjpegEncodeRetrieveBitstream(jpg,encoder,data,&bytes,0));C(cuCtxSynchronize());
   UInt h[]={UInt(bytes),c.serial,c.base+c.samples,c.mode,c.w,c.h};
   if(fwrite(h,1,sizeof(h),stdout)!=sizeof(h)||fwrite(data,1,bytes,stdout)!=bytes||fflush(stdout))break;
   p.prev=c;
   auto temp=p.film;p.film=p.previous;p.previous=temp;
 }
}
int main(int argc,char**argv){
 _setmode(_fileno(stdin),_O_BINARY);_setmode(_fileno(stdout),_O_BINARY);setvbuf(stderr,0,_IONBF,0);
 init();programs();loadHouse(argc>1&&strcmp(argv[1],"--bake")==0);
 if(argc>1&&strcmp(argv[1],"--bake")==0)bake(argc>2?atoi(argv[2]):48,argc>3?atoi(argv[3]):3);
 else serve();
 return 0;
}