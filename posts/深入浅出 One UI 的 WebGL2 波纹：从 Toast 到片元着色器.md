---
title: 深入浅出 One UI 的 WebGL2 波纹：从 Toast 到片元着色器
slug: one-ui-toast-webgl2-ripple
publishedAt: 2026-12-07T17:17
summary: 从 One UI 的 Toast 出发，拆解 DOM 快照如何成为 WebGL2 纹理，反向采样如何让页面先收拢再弹开，以及波峰、模糊、色散和透明合成如何画成一帧。
keywords:
  - One UI
  - WebGL2
  - Toast 波纹
  - GLSL 片元着色器
  - 反向纹理采样
  - DOM 快照
  - Mipmap
tags:
  - One UI
  - WebGL
  - 前端动效
  - 源码解析
---

## 前言

上一篇介绍 One UI 时，我拆了数字滚轮、gooey 导航和目录里的纸飞机。这次单独看一个效果。Toast 出现的时候，它周围的文字和图标会先向通知的位置收拢，接着，一圈波纹把它们向外推开，页面又恢复原样。可以留意录屏里通知旁边的文字边缘。\
[上一篇 One UI 介绍](/blog/one-ui-animated-shadcn-registry) · [Toast 波纹演示录屏](https://ui.huzhihui.com/componentdemos/toast-ripple.mp4)

我想弄明白的是，为什么着色器**向外取色**的时候，画面看起来反而在**往里收**？把这个方向想清楚，后面的波峰、拖尾和色散就都能从同一套采样坐标里推出来。

本文以 One UI 的 `baa45a1` 提交为准。从 React 里的触发点开始，涉及的 WebGL2 概念会跟着代码讲。波纹的实现来自 `bilalgursen/liquid-glass`，上游源码标注它移植了 Noman Ijaz 的 GlimmScope 动效。\
[One UI 源码版本](https://github.com/zhihui-hu/one-ui/tree/baa45a1325c3461ca218cef908cfa54b0a6862a0) · [Liquid Glass 上游实现](https://github.com/bilalgursen/liquid-glass/blob/844f2ae/src/components/liquid-glass/glass-gather.ts) · [glimm 项目](https://glimm.dev/)

## 一个 Toast 怎么触发页面波纹

先看组件的用法。`Toaster` 默认开启波纹，通常在应用里挂载一次。调用 `toast.success()` 就能看到效果。 [One UI Toast 组件](https://ui.huzhihui.com/components/toast)

```tsx
'use client';

import { Toaster, toast } from '@/components/ui/toast';

export function Demo() {
  return (
    <>
      <Toaster position="bottom-right" />
      <button onClick={() => toast.success('保存成功')}>保存</button>
    </>
  );
}
```

入口在 `ToastCard` 的 `useEffect`。`playToastRipple` 先找到 Sonner 的通知节点和容器，再动态导入 `glass-gather.ts`。等模块载入，代码会确认卡片仍在 DOM 里，并且这条通知在最前面、可见、尚未被移除。这样，模块加载期间如果通知已经退场，波纹也会跟着取消。`useEffect` 返回的清理函数既能取消尚未开始的播放，也能停止正在播的波纹。\
[ToastCard 的触发代码](https://github.com/zhihui-hu/one-ui/blob/baa45a1325c3461ca218cef908cfa54b0a6862a0/components/ui/toast.tsx#L273-L290) · [playToastRipple 源码](https://github.com/zhihui-hu/one-ui/blob/baa45a1325c3461ca218cef908cfa54b0a6862a0/components/liquid-glass/toast-ripple.ts)

圆心的取法也有讲究。横坐标取卡片矩形的中心。纵坐标用通知容器的上沿或下沿加减半个卡片高度，以容器边缘确定落点，避免入场时卡片的纵向位移带偏圆心。最后把视口坐标交给 `gatherPage({ x, y }, options)`，并通过 `skip` 把整个 Sonner 容器排除在快照之外。 [波纹圆心与快照选项](https://github.com/zhihui-hu/one-ui/blob/baa45a1325c3461ca218cef908cfa54b0a6862a0/components/liquid-glass/toast-ripple.ts#L23-L31)

```mermaid
flowchart TD
  toast[Toast 出现] --> point[确定波纹圆心与作用区域]
  point --> clock[gatherPage 计算当前帧参数]
  point --> snapshot[Canvas 2D 绘制局部页面]
  snapshot --> texture[上传页面纹理并生成 Mipmap]
  clock --> shader[片元着色器计算采样坐标]
  texture --> shader
  shader --> overlay[透明 Canvas 覆盖原页面]
```

## 着色器从哪里拿到页面像素

WebGL2 可以对传给它的纹理取色。浏览器已经排版、绘制好的 DOM 在自己的渲染流程里，One UI 要先准备一份可供采样的像素数据。这里用了两个 Canvas。

1. **Canvas 2D 负责准备输入。** `play()` 从波纹圆心向四周取一个矩形，再裁到视口内。默认 `span = 420`，`reach = span × 1.15 = 483` CSS px。`take()` 先填一层页面底色，再让 `drawDom()` 按元素在视口中的位置，把相关区域里的背景、文字和图像等内容画进去。
2. **WebGL2 Canvas 负责输出。** `texStorage2D()` 按尺寸分配 `RGBA8` 纹理和各级 Mipmap，`texSubImage2D()` 把 2D Canvas 更新到第 0 级，接着 `generateMipmap()` 生成更小的纹理版本。片元着色器通过 `uPage` 读取这张纹理，绘制结果显示在固定定位的透明 Canvas 上。\
   [局部快照与纹理上传](https://github.com/zhihui-hu/one-ui/blob/baa45a1325c3461ca218cef908cfa54b0a6862a0/components/liquid-glass/glass-gather.ts#L308-L401) · [WebGL 2 规范](https://registry.khronos.org/webgl/specs/2.0.0/)

`drawDom()` 是一套近似的 DOM 绘制实现。它会读取布局与计算样式，文字会用 Canvas 重新绘制，阴影和伪元素等细节可能丢失。跨域图片能正常显示在 `<img>` 里，但能否用于 Canvas 读回像素还取决于 CORS。源码会先在 `1 × 1` 的临时 Canvas 上试画并尝试读回，遇到不符合要求的图片会尝试 CORS 副本。最终仍无法安全读取的图像会从快照里略过，避免整张快照因画入该图像而失去上传资格。 [DOM 快照与图像处理](https://github.com/zhihui-hu/one-ui/blob/baa45a1325c3461ca218cef908cfa54b0a6862a0/components/liquid-glass/dom-snapshot.ts)

### 三种坐标怎么对齐

每帧绘制只调用一次 `drawArrays(gl.TRIANGLES, 0, 3)`。顶点缓冲区里是 `(-1, -1)`、`(3, -1)`、`(-1, 3)`。这个大三角形会覆盖整个裁剪空间里的可见矩形，光栅化以后，片元着色器就能为覆盖到的输出位置逐一算颜色。顶点着色器用 `1.0 - vUV.y` 翻转纵轴，随后插值得到的 UV 就和左上角为原点的快照对齐。\
[顶点着色器](https://github.com/zhihui-hu/one-ui/blob/baa45a1325c3461ca218cef908cfa54b0a6862a0/components/liquid-glass/glass-gather.ts#L86-L93) · [顶点缓冲区](https://github.com/zhihui-hu/one-ui/blob/baa45a1325c3461ca218cef908cfa54b0a6862a0/components/liquid-glass/glass-gather.ts#L257-L265)

| 坐标                     | 源码里怎么用                                                                                                                        |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| 视口 CSS 像素            | `getBoundingClientRect()` 给出 Toast 的位置，绘制区左上角为 `(left, top)`。                                                         |
| 绘制区 CSS 像素          | `uO = (point.x - left, point.y - top)` 是局部圆心，`px = vUV * uRes` 是当前片元的局部位置。距离、位移和模糊半径在同一个单位里计算。 |
| 纹理 UV 和绘图缓冲区像素 | 取色时用 `p / uRes` 转成归一化 UV。实际 Canvas 缓冲区按 `min(devicePixelRatio, 2)` 缩放，裁剪和纹理细节层级会用到这个倍率。         |

波纹半径使用 CSS 像素还有一个好处。假设绘制区宽 600 px、高 300 px，横向 `0.1` UV 表示 60 px，纵向 `0.1` UV 只表示 30 px。先把 UV 转回 CSS 像素再求距离，半径相同的点才能围成圆。 [片元坐标和采样函数](https://github.com/zhihui-hu/one-ui/blob/baa45a1325c3461ca218cef908cfa54b0a6862a0/components/liquid-glass/glass-gather.ts#L118-L145)

## 波纹的核心是反向采样

先把模糊和其他效果放一边。假设圆心在一条水平线的 `x = 0`，原图里有一根竖线在 `x = 110`。现在要算输出画面上 `x = 100` 的颜色。如果让它去原图的 `x = 110` 取色，原本在 110 的竖线就会出现在 100，**向外读出了向内移的效果**。

```text
输出位置                   原图中被读取的位置
 x = 100  <------ 取色 ------  x = 110
```

换成 `x - 10` 取色，原图里同一根线就会出现在输出的 `x = 120`，看起来向外移动。我们总是站在输出位置 `px` 上，反过来问它该读输入纹理的哪里。源码里的 `move` 就是**采样坐标的偏移量**，它的正负要从取色方向来理解。由输出向输入查找还有一个好处。画面被拉伸时，相邻的输出像素依然各自有地方取色，纹理插值可以为它们补出过渡。

### 先把页面往圆心收

下面摘出片元着色器里计算收拢的几行。`d` 是圆心指向当前片元的向量，`dist` 是它的长度。 [收拢公式](https://github.com/zhihui-hu/one-ui/blob/baa45a1325c3461ca218cef908cfa54b0a6862a0/components/liquid-glass/glass-gather.ts#L134-L146)

```glsl
vec2 d = px - uO;
float dist = length(d);
float near = exp(-dist / (uLean.y * uSpan));
vec2 move = d * uGather * uLean.x * near;
```

`move` 沿着 `d` 向外，所以 `px + move` 读到的是更远的内容。画面看起来就往圆心收。圆心上的 `d` 等于零，采样位置留在原处。离圆心很远时，指数衰减又把偏移压了下去。

最明显的位置在哪里？把其他系数暂时看作常量，位移大小正比于 `dist × exp(-dist / L)`，其中 `L = 0.45 × span`。前面的 `dist` 随距离增加，后面的指数项随距离衰减，两项相乘在 `dist = L` 处最大。按默认参数算，收拢的位移在离圆心约 **189 CSS px** 的一圈最强。收拢阶段的模糊还有一个单独的门槛，圆心周围 `48 CSS px` 内这部分模糊为零，再向外逐渐增强。 [参数与收拢着色器](https://github.com/zhihui-hu/one-ui/blob/baa45a1325c3461ca218cef908cfa54b0a6862a0/components/liquid-glass/glass-gather.ts#L59-L76)

### 释放时让波峰和波谷经过同一个点

收拢结束后，JavaScript 每帧把当前的波峰半径 `uFront` 传给着色器。片元只要比较自己的 `dist` 和这个半径，就知道自己在波峰前方还是后方。这就是 `u` 的含义。 [波峰、波谷和拖尾源码](https://github.com/zhihui-hu/one-ui/blob/baa45a1325c3461ca218cef908cfa54b0a6862a0/components/liquid-glass/glass-gather.ts#L148-L158)

```glsl
float u = (dist - uFront) / uWidth;
float crest = exp(-u * u);
float trough = exp(-pow((u + 2.6) / 1.4, 2.0));
move -= dir * (crest * uWave.y - trough * uWave.z) * uRing * uScale;
```

- **波峰经过时，`u ≈ 0`。** `crest` 接近 1，位移公式减去朝外的 `dir`，采样向圆心偏。套回刚才的竖线例子，画面会被向外推。
- **波峰过去后，`u` 变成负数。** 波谷公式的中心在 `u = -2.6`，也就是落在波峰后面约 `2.6 × uWidth` 的位置。这里波谷项占主导，采样向外偏，画面被轻轻拉回。
- **离这两个位置越远，作用越弱。** `exp(-x²)` 只在中心附近明显。默认 `uWidth = 0.5 × reach / sqrt(28)`，约 `45.6 CSS px`。源码里 `22` 和 `8` 是波峰、波谷的振幅系数，最终还要乘上时间强度 `uRing`、尺寸系数 `uScale` 和外缘衰减 `within`。画面上看到的偏移会随时间和位置变化。 [参数与 Uniform 的计算](https://github.com/zhihui-hu/one-ui/blob/baa45a1325c3461ca218cef908cfa54b0a6862a0/components/liquid-glass/glass-gather.ts#L386-L401)

可以把 `uFront` 当作一把沿着半径向外滑的尺子。某一帧，距圆心同样远的点处在波形的同一个位置，所以能看到一圈波纹。下一帧把尺子往外移，这一圈就跟着往外扩。每帧只需要当前的参数和页面纹理，就能算出整圈的形状。

这里有个 GLSL 细节。上面两处曲线是按平方的数学含义来读的。源码对波谷和拖尾使用 `pow(x, 2.0)`，而 `x` 在波峰内侧可能为负。GLSL ES 3.00 规定负底数的 `pow` 结果未定义。手写同类公式时，直接写 `x * x` 就能准确表达平方。这是从规范能看出来的可移植性边界。 [GLSL ES 3.00 §8.2 指数函数](https://registry.khronos.org/OpenGL/specs/es/3.0/GLSL_ES_Specification_3.00.pdf#page=94)

### 波纹怎么从出现走到消失

`gatherPage()` 每帧算四个数，分别控制收拢、收拢时的模糊、波峰半径和波纹强度。`play()` 通过 `engine.drive(step)` 接入玻璃引擎的帧调度，波纹本身用 `performance.now() - began` 算经过了多少毫秒。中间有慢帧时，下一帧会直接取当时应有的进度。\
[时间曲线源码](https://github.com/zhihui-hu/one-ui/blob/baa45a1325c3461ca218cef908cfa54b0a6862a0/components/liquid-glass/glass-gather.ts#L514-L532) · [引擎帧调度](https://github.com/zhihui-hu/one-ui/blob/baa45a1325c3461ca218cef908cfa54b0a6862a0/components/liquid-glass/engine.ts#L2769-L2789)

| 从波纹动效开始计时 | 发生什么                                                                                                                         |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| `0–360 ms`         | `ease(p) × p` 让页面向圆心收拢，同时增加收拢阶段的模糊。                                                                         |
| `360–580 ms`       | 收拢强度用二次曲线回落至零，向外的波纹同时开始传播。                                                                             |
| `360–1460 ms`      | 波峰从作用半径的 `8%` 向外扩到边缘，先快后慢。强度由 `140 ms` 和 `120 ms` 两条同时开始的渐入曲线乘上随传播进度变小的衰减量得到。 |

前两个阶段容易和后一个加错。`220 ms` 的松手回弹与 `1100 ms` 的波纹传播从同一时刻开始，所以整段默认时间是 `360 + 1100 = 1460 ms`。半径与强度也各自计时。例如释放后的第 `550 ms`，传播时间刚过一半，波峰已经到作用半径约 `83%` 的位置，强度约为 `44%`。这些数值来自源码曲线。 [GATHER 常量与时间计算](https://github.com/zhihui-hu/one-ui/blob/baa45a1325c3461ca218cef908cfa54b0a6862a0/components/liquid-glass/glass-gather.ts#L59-L76)

## 模糊和色散怎么叠上去

位移已经能让文字弯起来。玻璃感还来自两个细节。经过波峰的区域会拖出一条略偏后方的模糊带，文字这样的高对比边缘会出现细微的红蓝错位。

### 模糊半径决定采样范围和纹理层级

收拢模糊与波峰后的拖尾一起累加到 `blur`。`soft(sp, blur)` 以偏移后的坐标 `sp = px + move` 为中心取色。半径小于 `0.4 CSS px` 时只读原始层一次。达到阈值后，采样点包含中心点和黄金角螺旋上的 15 个邻近点，最后取 16 个样本的平均。 [soft 函数](https://github.com/zhihui-hu/one-ui/blob/baa45a1325c3461ca218cef908cfa54b0a6862a0/components/liquid-glass/glass-gather.ts#L118-L132)

```glsl
float lod = max(0.0, log2(r * uDpr / 5.0));
vec4 acc = page(p, lod);
for (int i = 1; i < 16; i++) {
  float fi = float(i);
  float a = fi * 2.39996;
  acc += page(p + vec2(cos(a), sin(a)) * sqrt(fi / 16.0) * r, lod);
}
return acc / 16.0;
```

`2.39996` 弧度接近黄金角，相邻采样点在角度上会错开。半径用 `sqrt(fi / 16.0)` 拉开，圆盘面积和半径的平方成正比，这样样本会更均匀地铺在圆盘上。

Mipmap 解决的是另一个问题。半径拉大以后，固定数量的采样点彼此更远。如果每个点都读原始纹理，细字或细线可能会留下断开的纹理痕迹。这里用 `textureLod` 显式选择纹理层级，给大半径配一个更粗的纹理版本。比如 `r = 10`、`uDpr = 2` 时，`lod = log2(20 / 5) = 2`，对应原始纹理约四分之一的边长，单个样本已经包含更大范围的颜色信息。源码的 `LINEAR_MIPMAP_LINEAR` 还允许相邻层级之间平滑过渡。\
[GLSL ES 3.00 §8.9 纹理采样](https://registry.khronos.org/OpenGL/specs/es/3.0/GLSL_ES_Specification_3.00.pdf#page=107) · [纹理过滤配置](https://github.com/zhihui-hu/one-ui/blob/baa45a1325c3461ca218cef908cfa54b0a6862a0/components/liquid-glass/glass-gather.ts#L369-L382)

### 色散只额外读两个位置

先用 `soft()` 算出基础颜色。波峰附近的 `split` 大于 `0.3 CSS px` 时，再沿径向向外取一次红通道，向内取一次蓝通道。绿色留在基础颜色里。 [波峰附近的通道偏移](https://github.com/zhihui-hu/one-ui/blob/baa45a1325c3461ca218cef908cfa54b0a6862a0/components/liquid-glass/glass-gather.ts#L175-L186)

```glsl
col.r = page(sp + dir * split, lod).r;
col.b = page(sp - dir * split, lod).b;
```

拿深色文字和浅色背景的边缘来想，红通道可能刚好读到文字，蓝通道却已经读到背景。三个通道跨过边界的时机不同，就会出现一条很细的彩边。颜色来自当前页面，背景换掉以后，彩边也会跟着变。

## 怎么让快照和真实页面接得上

只要把整块快照覆盖到页面上，文本重绘产生的差异和漏掉的阴影就可能沿着矩形边缘露出来。源码把透明度交给当前像素的变形程度。`within` 先在作用区外缘把位移和模糊一起衰减到零，然后 `shown` 决定当前片元盖住多少真实页面。 [遮罩与输出颜色](https://github.com/zhihui-hu/one-ui/blob/baa45a1325c3461ca218cef908cfa54b0a6862a0/components/liquid-glass/glass-gather.ts#L140-L186)

```glsl
float shown = smoothstep(0.2, 1.2, length(move) + blur);
// 中间计算采样位置与颜色
outColor = vec4(col.rgb * shown, shown);
```

例如位移只有 `0.1 CSS px`、模糊为零，`shown` 就是零，片元会提前返回透明色，底下的真实 DOM 直接透出来。中间范围用 `smoothstep` 平滑衔接。上下文以 `premultipliedAlpha: true` 创建，所以输出 RGB 同时乘上 `shown`，让浏览器用预乘 alpha 把波纹层合到页面上。 [WebGL 规范中的上下文参数](https://registry.khronos.org/webgl/specs/latest/1.0/#CONTEXT_CREATION_PARAMETERS)

Canvas 自身设了 `pointer-events: none` 和 `aria-hidden`。默认层级在 Toast 容器下一层，再加上前面的 `skip`，这条通知由原来的 DOM 继续显示。通知里的关闭按钮、交互和文字都可以继续走自己的逻辑。\
[波纹 Canvas 配置](https://github.com/zhihui-hu/one-ui/blob/baa45a1325c3461ca218cef908cfa54b0a6862a0/components/liquid-glass/glass-gather.ts#L266-L277) · [Toaster 门户与层级](https://github.com/zhihui-hu/one-ui/blob/baa45a1325c3461ca218cef908cfa54b0a6862a0/components/ui/toast.tsx#L460-L496)

## 正常播放时到底在重复做什么

WebGL2 负责的是取色和像素变形。一次 `take()` 还涉及遍历 DOM、读计算样式和布局、用 Canvas 2D 重绘、上传纹理、生成 Mipmap。源码分别控制这两部分的工作量。 [快照刷新与每帧绘制](https://github.com/zhihui-hu/one-ui/blob/baa45a1325c3461ca218cef908cfa54b0a6862a0/components/liquid-glass/glass-gather.ts#L418-L499)

1. **能复用的快照就复用。** 静态区域通常只在开始时拍一张。缺失的图片或图标加载后，`onStale` 会标记下次需要补拍。动画期间，源码大约每 `120 ms` 检查 `document.getAnimations()`，检查到仍在运行、位于绘制区域内且未被排除的动画才重拍。这个检测看的是 Web Animations 能拿到的动画对象，例如 CSS 动画和过渡。普通 JavaScript 逐帧改样式、视频播放等变化单独发生时，快照可能停留在取样那一刻。
2. **先缩小绘制区，再减少取样。** 收拢阶段的 `shownWithin()` 根据位移和模糊的上界估算可能可见的范围，用 `gl.scissor()` 限制绘制范围。它的裁剪坐标以绘图缓冲区左下角为原点，所以 JS 用 `canvas.height - y1` 换算纵坐标。波纹强度大于零时，JS 会放开到整个作用区，片元再根据 `shown` 判断是否可以跳过纹理读取。DPR 上限也直接限制了要处理的片元数量。\
   [作用范围估计](https://github.com/zhihui-hu/one-ui/blob/baa45a1325c3461ca218cef908cfa54b0a6862a0/components/liquid-glass/glass-gather.ts#L189-L214) · [OpenGL ES 3.0 规范](https://registry.khronos.org/OpenGL/specs/es/3.0/es_spec_3.0.pdf)
3. **快照失去对应关系时就结束。** 对 Toast 这条调用路径，滚动、窗口尺寸变化、Toast 卸载或播放走完都会让覆盖层撤掉。连续触发时，后一个接手前一个的收拢强度，结束旧的播放，再用新圆心、新快照计算后续帧。页面上只保留一层波纹。

用户在系统里打开了减少动态效果，或者页面当前处于隐藏状态，波纹会跳过启动。WebGL2 上下文创建失败时也是一样。用户仍然能收到 Toast，业务侧可以用 `<Toaster ripple={false} />` 单独关闭这个效果。\
[波纹启动条件](https://github.com/zhihui-hu/one-ui/blob/baa45a1325c3461ca218cef908cfa54b0a6862a0/components/liquid-glass/glass-gather.ts#L502-L507) · [W3C prefers-reduced-motion](https://www.w3.org/TR/mediaqueries-5/#prefers-reduced-motion)

## 结语

再回到开头那条竖线。它显示在哪里，取决于哪个输出像素读到了它。One UI 让这个读取位置随半径和时间变化，往外取色时画面收拢，波峰经过时改向内取色，画面便被推出去。这个做法能直接用页面原有的文字和图形表现形变，也让局部快照的质量和更新时机成了效果的一部分。
