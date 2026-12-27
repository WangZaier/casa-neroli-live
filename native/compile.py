"""Build an isolated Windows OptiX pipeline using installed NVIDIA and Zig toolchains."""
import os,sys,ctypes as C,subprocess,pathlib,shutil
from pathlib import Path
P=Path(__file__).resolve().parent
W=P.parent/os.getenv('NEROLI_BUILD','.')/'.build'; W.mkdir(parents=True,exist_ok=True)
installed=Path(os.environ.get('RT_TOOLS','D:/DeveloperProjects/WindwardTidemark/work/coco-rt-build'))
zig=os.environ.get('ZIG_EXE') or shutil.which('zig') or str(installed/'compiler/ziglang/zig.exe')
optix=Path(os.environ.get('OPTIX_ROOT',installed/'optix'))/'include'
cuda=Path(os.environ.get('CUDA_PATH','D:/cuda'))
cudabin=os.add_dll_directory(str(cuda/'bin'))
dll=C.WinDLL(str(next((cuda/'bin').glob('nvrtc64_*_0.dll'))))
prog=C.c_void_p()
source=(P/'light.cu').read_bytes()
def check(x):
 if x:raise RuntimeError('NVRTC status '+str(x))
check(dll.nvrtcCreateProgram(C.byref(prog),source,b'light.cu',0,None,None))
options=[b'--std=c++17',b'--gpu-architecture=compute_86',b'--use_fast_math',b'-DNDEBUG',*[('-I'+str(p)).encode() for p in [P,optix,cuda/'include']]]
r=dll.nvrtcCompileProgram(prog,len(options),(C.c_char_p*len(options))(*options))
sz=C.c_size_t()
check(dll.nvrtcGetProgramLogSize(prog,C.byref(sz)))
log=C.create_string_buffer(sz.value);check(dll.nvrtcGetProgramLog(prog,log))
if log.value:print(log.value.decode('utf8','replace'))
check(r);check(dll.nvrtcGetPTXSize(prog,C.byref(sz)))
ptx=C.create_string_buffer(sz.value);check(dll.nvrtcGetPTX(prog,ptx));check(dll.nvrtcDestroyProgram(C.byref(prog)))
(W/'trace.ptx').write_bytes(ptx.value)
print('Compiled',sz.value,'bytes',flush=True)
if '--gpu' in sys.argv:sys.exit(0)
env=dict(os.environ,ZIG_GLOBAL_CACHE_DIR=str(P.parent/'.build/zcache'),ZIG_LOCAL_CACHE_DIR=str(P.parent/'.build/local'))
lib=Path(zig).parent/'lib'
if (lib/'std').is_dir():env.setdefault('ZIG_LIB_DIR',str(lib))
subprocess.run([zig,'cc','-std=c++17','-DNOMINMAX','-DNDEBUG','-O3','-fno-exceptions','-fno-rtti','-Wno-ignored-pragmas','-Wno-pragma-pack','-Wno-unknown-pragmas','-Wno-macro-redefined','-I'+str(optix),'-I'+str(cuda/'include'),str(P/'house.cpp'),str(cuda/'lib/x64/cuda.lib'),str(cuda/'lib/x64/nvjpeg.lib'),'-lcfgmgr32','-ladvapi32','-o',str(W/'neroli.exe')],cwd=W,env=env,check=True)
print('Compiled',W/'neroli.exe')