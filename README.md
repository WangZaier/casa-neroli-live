# 橙花庭院 · WebGPU 光追与全屋建模测试

这是一个用 **Three.js 和 WebGPU** 测试浏览器光线追踪与全屋三维建模的项目。你可以从林荫街道走进花园，穿过门廊进入客厅，再沿楼梯上到二层。试着关掉室内灯、走近床边或改变看玻璃的角度，观察光照、织物和反射如何变化。

**[在 GitHub Pages 进入全屋漫游](https://wangzaier.github.io/casa-neroli-live/)**　·　[从街景出发](https://wangzaier.github.io/casa-neroli-live/?room=avenue)　·　[轻量版](https://wangzaier.github.io/casa-neroli-live/?profile=phone)　·　[COCO 星云作品页](https://coco-starcloud.com/index.html?game=neroli)

[![实机画面，正午的阳光透过拱窗照进客厅](webgpu-living.webp)](https://wangzaier.github.io/casa-neroli-live/?room=living)

## 在浏览器里体验

桌面端用鼠标拖动环顾，W / A / S / D 移动，M 选择空间，F 切换飞行，L 开关室内灯。触屏用左下角摇杆移动，拖动画面转向，双指缩放。

| 模式 | 首次加载的场景数据 | 入口 |
| --- | ---: | --- |
| 桌面精度 | 约 675 MB | [超清客厅](https://wangzaier.github.io/casa-neroli-live/?profile=desktop&quality=ultra) |
| 轻量精度 | 约 174 MB | [轻量客厅](https://wangzaier.github.io/casa-neroli-live/?profile=phone) |

主入口会按设备选择资源。建议在 Wi-Fi 下体验，首次加载期间可切换资源版本。GitHub Pages 版用网格绘制可见表面，再用 WGSL 在场景中追踪反射光线。光照结合预计算的间接光、实时阴影和停驻后的多帧采样。浏览器不支持 WebGPU 时尝试 WebGL 2。CUDA / OptiX 渲染是单独的本机可选项，网页访客无需安装。

## 首次从 GitHub 运行

代码和导航缩略图在本仓库。模型、材质、光照与同机位对比原图保存在 [v1.0.0 发布附件](https://github.com/WangZaier/casa-neroli-live/releases/tag/v1.0.0) 的 `CasaNeroli-Scene.zip`。只下载 GitHub 的 Source code 会缺少场景数据。

以下 PowerShell 命令使用 Git 与 Node.js 24。公开下载无需 GitHub 账号。

```powershell
git clone https://github.com/WangZaier/casa-neroli-live.git
Set-Location casa-neroli-live
curl.exe -fL --retry 3 -o CasaNeroli-Scene.zip https://github.com/WangZaier/casa-neroli-live/releases/download/v1.0.0/CasaNeroli-Scene.zip
Expand-Archive -LiteralPath .\CasaNeroli-Scene.zip -DestinationPath .
npm.cmd ci
npm.cmd start
```

也可从发布页手动下载源码和场景包，解压到同一个根目录。确认 `assets/chunks/index.json` 与 `app/scene-living-1.png` 已就位，再执行最后两条命令。打开 [WebGPU 客厅](http://127.0.0.1:43218/?room=living&engine=webgpu&quality=ultra) 即可。PC 鼠标向哪边拖就朝哪边看，触屏保留手指拖动画面的方式。

* **桌面与轻量双版本静态站** 执行 `npm.cmd run build:site` 生成 `public-site`。将该目录里的内容一起放到 HTTPS 静态站点。保留 `scene` 里的分块原始字节，不要为 `.bin` 或 `.z` 强行添加 gzip 响应头。应用会按清单拼接或解压，单块最多 8 MiB。
* **手机静态版** 可直接下载同一发布页的 `CasaNeroli-Mobile.zip`，或在装好场景与依赖后执行 `npm.cmd run build:mobile` 生成 `mobile-site`。
* **可选本机 RTX** 将 `CasaNeroli-RTX-Win64.zip` 解压到项目根目录，保留 `.build` 和 `assets` 的层级。需要兼容的 Windows x64、NVIDIA 显卡、驱动和 CUDA 运行库。使用 WebGPU 或 WebGL 2 时可以跳过此包。
* **工程范围** 这里保存当前漫游的代码、已转换的场景和本机 RTX 数据。下文中从 Blender 重新提取、烘焙或制作资产的步骤还需要独立的 Atelier 源工程和本地中间文件。早期版本、原始 Blender 工程和处理缓存不随本仓库分发。

## 更新 GitHub Pages

由维护者在 [Pages 发布页面](https://github.com/WangZaier/casa-neroli-live/actions/workflows/pages.yml) 选择 `Run workflow`，分支选 `main`。发布时读取 v1.0.0 的场景包，校验 SHA-256，构建并只部署 `public-site` 里的网页文件。更换场景包时需要一起更新 [工作流](.github/workflows/pages.yml) 中的版本和校验值。普通提交不会触发发布。

## 再次打开本机版本

打开 [正午林荫街景](http://127.0.0.1:43218/?room=avenue&quality=ultra)、[客厅](http://127.0.0.1:43218/) 或 [从街边步行到客厅](http://127.0.0.1:43218/?room=street&walk=living)。如果电脑重启过，在这个文件夹双击 `Start-Here.cmd`，保留打开的服务窗口，再用 Chrome 访问上述链接。端口已经在使用时，先试现有链接。也可在这里执行 `npm.cmd start`。服务仅监听本机回环地址。

## 同机位看变化

[拖动分界线对比](http://127.0.0.1:43218/compare.html?room=avenue) 可以看林荫街景、住宅立面、花坛、客厅和主卧。左侧为此次调整前的正午版，右侧为新版。使用滑块时也可以按方向键，Home 显示完整新版，End 显示完整旧版。「显示全图」保留整个横向画幅。两张原图分别可在底部打开。点击「进入漫游」后，会从当前机位加载完整三维场景。

[廊架餐区](http://127.0.0.1:43218/?room=pergola&engine=webgpu&quality=ultra) 便于观察木桌上的斑驳树影。[草间视角](http://127.0.0.1:43218/?room=meadow&engine=webgpu&quality=ultra)、[花丛近景](http://127.0.0.1:43218/?room=bloom&engine=webgpu&quality=ultra)、[餐桌近景](http://127.0.0.1:43218/?room=breakfast&engine=webgpu&quality=ultra) 和 [床尾织物](http://127.0.0.1:43218/?room=bedside&engine=webgpu&quality=ultra) 采用自由飞行相机，触发点在各区域「直接到达」列表的末尾。按 F 回到附近可步行的位置。移动版也能到达这些机位，但没有桌面近景景深。

## 看房

* 拖动画面环顾，W A S D 或左下摇杆行走，Shift 加速。双击地面会沿可行走区域前往。
* M 打开空间菜单。选「直接到达」可以切换机位，选「步行前往」会沿可通行路线穿过门洞和楼梯。行走中可拖动转头，按 Esc 或点「停止」即可停下。
* F 切换自由飞行，E 上升，Q 下降。飞行可以穿过建筑，切回步行会寻找附近的可落脚区域。R 回客厅。
* L 开关室内灯，H 隐藏或恢复界面，滚轮或双指缩放。画面设置提供亮度、视角、画质和帧率。相机图标保存当前视角的 PNG。
* [一层玄关](http://127.0.0.1:43218/?room=hall)、[餐厅](http://127.0.0.1:43218/?room=table)、[二层主卧](http://127.0.0.1:43218/?room=suite)、[前院花坛](http://127.0.0.1:43218/?room=flowers)、[住宅立面](http://127.0.0.1:43218/?room=street) 都能单独打开。


## 画质和设备

| 看什么 | 本机入口 |
| --- | --- |
| 先体验自然光、室内灯和家具材质 | [WebGPU 超清客厅](http://127.0.0.1:43218/?engine=webgpu&quality=ultra) |
| 沿车道看树冠、树影和街道尽头 | [林荫街景](http://127.0.0.1:43218/?room=avenue&quality=ultra) |
| 从路中央走近单车，再看车篮和轮辐 | [走到院墙边](http://127.0.0.1:43218/?room=avenue&walk=bicycle&quality=ultra) |
| 反向看门前街道 | [沿街树荫](http://127.0.0.1:43218/?room=street2&quality=ultra) |
| 走过院墙、前院和入户门 | [街景到客厅](http://127.0.0.1:43218/?room=street&walk=living) |
| 看床品和薄纱 | [主卧](http://127.0.0.1:43218/?room=suite&quality=ultra) |
| 从楼下经楼梯到二楼 | [客厅到主卧](http://127.0.0.1:43218/?room=living&walk=suite) |
| 在这台电脑试用适配手机的资源 | [移动版](http://127.0.0.1:43218/?profile=phone) |
| 不支持 WebGPU 时看同一套场景 | [WebGL 2](http://127.0.0.1:43218/?engine=webgl) |
| 对比本机显卡计算的结果 | [本机 RTX](http://127.0.0.1:43218/?engine=rtx) |

优先选择 Three.js r180 的 WebGPURenderer。页面检查实际后端和设备，直接使用它的 WebGPU 设备执行自定义 WGSL 绘制和计算。右上角可查看当前引擎、调整亮度和视角、切换画质。首开需要编译着色器并读取几百 MB 的场景数据。加载图会在三维绘制开始后消失。

* 桌面「清晰」适合连续走动。「超清」的画布最长边上限为 3200 像素，实际分辨率取决于屏幕和浏览器缩放。停留时最多累积 48 次光照采样。桌面「清晰」和「超清」提供近景对焦，镜头停下且焦点靠近时，用不同的镜头采样位置表现景深。可在设置关闭，也可在网址中加 `&focus=off`。画面设置里的帧率按移动时程序提交的渲染帧统计，不能代表显示器的实际刷新率。
* WebGPU 通过网格确定可见表面，阴影来自日照深度图。玻璃、金属和其他光泽表面的反射由计算着色器在三维场景中求交。停驻后增加子像素采样，对附近的表面补算短距离遮挡和一次间接光修正。基础间接光与室内灯光预先计算、分别存储。反射使用简化网格，薄纱、玻璃、花叶和镜中远景会与离线渲染有差异。
* WebGPU 初始化或运行失败时回退到 WebGL 2。WebGL 2 使用 GLSL 的网格、阴影与反射管线。手机版只需要这两种浏览器后端。移动时优先保证行走和视角跟手，停下会继续细化。切换浏览器后端时，移动版会释放上一套模型。
* 桌面按 T 切到本机 RTX，再按 T 回到上次选择的浏览器渲染器。本机 RTX 使用同一场景来源，由 CUDA 和 OptiX 按视点计算后通过回环连接回传 JPEG，需要这台电脑上的 NVIDIA 驱动和 CUDA 库。只看 WebGPU 或 WebGL 2 时无需启动 Blender 或本机 RTX 程序。

## 正午光照

室外采用约 62° 太阳高度角的晴天光照。这里的正午是美术设定，没有绑定城市、实际日期或当地太阳轨迹。室内灯默认开启。按 L 切换时只影响灯具，日照和树影继续保留。镜头从室外进屋时自动适应亮度。

## 光影与材质

参考 Cat Garden 的叶脉、逆光透射、接触阴影和镜头采样思路，使用当前住宅的材质和几何数据，在 WebGPU 上实现。没有调用 Metal 离线渲染器。基础日光与室内灯沿用原场景。固体遮挡和多层树叶透光分别绘制，远处的树冠仍包含透明贴图。近处的细草使用弯曲的叶片，中距离减少弯折处的顶点。风的相位只在移动时推进，停稳后冻结以便多帧采样。微小草叶靠高度估算底部的遮蔽，日照阴影图使用静止几何。

玻璃、上釉器皿和黄铜用不同的反光和粗糙度。根据模型中的 26 个窗洞和墙体，在两层楼分别预先估算可见窗户，用于增强近处光泽表面的日光反射。小物体与动态遮挡仍然近似。物体透明或隔着多层玻璃时，反光会有误差。

## 手机上看

`127.0.0.1` 只指向当前设备。在手机上打开电脑的这个地址，访问的是手机本身。本机查看不会公开任何模型。

`CasaNeroli-Mobile.zip` 是可供 HTTPS 静态网站使用的版本。把解压目录中的 `index.html` 和同级资源保持在一起，可部署到可信任的 HTTPS 站点或子目录。移动版使用独立的材质分辨率和几何精度，超清档停下后累积 20 次光照采样。对比页的桌面原图不随移动版分发。手机上建议横屏，左下摇杆移动，拖动画面环顾，双指缩放。打开房间菜单后可选「步行前往」或「直接到达」。手机无法使用 WebGPU 时改用 WebGL 2，设备内存和 GPU 能力仍会影响体验。压缩包包含浏览器能下载的三维模型和材质，再次发布前请查看[素材来源](CREDITS.md)和 [Three.js 许可](THREE-LICENSE.txt)。

## 修改和更新

* 更新造型和光照后，在项目根目录依次运行 `python -B tools/field_detail.py` 和 `python -B tools/fit_cloth.py`。前者依赖已导出的物体边界、几何和照明，写入桌面和手机两套草木实例与光源数据。后者从 Blender 导出数据还原薄织物、柜门和卫浴拼花砖，并按原摆放位置生成刀叉。需要 NumPy 与 SciPy。`app/meadow.js` 负责实例和风，`app/finishes.js` 处理表面与局部高光。
* `node tools/mobile.mjs` 会先运行 `tools/portable-detail.mjs` 生成 `p-fitted.json`，保留原始灯丝、门廊植株、灯框和金属细件，并更新 `mobile-site`。要生成新的发布包，压缩 `mobile-site` 目录内的文件，确保 `index.html` 位于压缩包根目录。

* `app/live.js`、`app/view.js`、`app/navigation.js` 和 `app/places.js` 控制视角、步行路径与机位。
* `app/webgpu.js` 使用 `app/daylight.js`、`app/gloss.js` 中的 WGSL，`app/world.js`、`app/rays.js` 提供 WebGL 2。两种模式共用 `app/scene-data.js` 和 `assets/chunks`。数据更新后同步调整资源版本，以免混用旧网格和新索引。
* 行道树的材质和枝干由本机 Blender 源资产生成。重新提取该资产时，在 `tools/extract.py` 后依次用 Blender 后台执行 `tools/tree_maps.py`、用装有 NumPy、SciPy 的 Python 执行 `tools/tree_sprays.py`、用 Node 执行 `tools/tree_lod.mjs`。这三步分别取回原始 UV、读取实际枝叶分布、保留不同距离下的木质轮廓。再由 `tools/geometry.py` 组装。树叶是简化后的弯曲复叶和透明度贴图。
* 太阳方向、亮度和颜色参数来自 `tools/textures.py`，烘焙、浏览器直射光和反射使用同一组数值。修改太阳后要重新烘焙间接光和反射，并重新生成预览图。原生烘焙器按块上传直接光、取回反弹光，仅缓存随机访问的入射光场。确认最后一轮输出 `BAKED` 后再使用 `tools/light.mjs`。中途生成的 `out/irradiance.bin` 只有当时已完成的反弹次数。
* `tools/three-build.mjs` 打包 WebGPU 渲染器入口。`tools/browser.py` 保留薄织物正反面的独立法线和纹理坐标。`tools/motion.mjs` 生成移动索引，`tools/foliage.mjs` 保留复叶的透明度轮廓，`tools/variants.mjs` 生成手机资源和桌面原分辨率材质。`tools/secondary.py` 和 `tools/bvh.mjs` 分别处理反射网格和加速结构，传入 `--mobile` 选择手机版。
* `assets/*.bin`、`native/`、`.build/`、`ray.mjs` 和 `server.mjs` 包含本地模型、原生渲染器与本机服务。`out/` 保留预处理所需数据。`captures/` 中 `WebGPU-*.png` 为浏览器直接导出，`scene-*.jpg`、`square-*.jpg` 和 `room-*.jpg` 为本机 GPU 的宽屏加载图、窄屏加载图和缩略图。
* 可执行 `node tools/camera.mjs --previews` 更新常规加载图与缩略图。四个近景的缩略图来自网页实际导出的原帧，需要单独更新。`app/compare.html` 使用同目录的 `scene-机位-0.png` 和 `scene-机位-1.png`，新旧两张图应当同机位、同尺寸。打开同目录的 `CREDITS.md` 查看资产来源。
