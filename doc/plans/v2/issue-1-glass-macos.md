# issue #1 — 输入框液态玻璃在 macOS 显示异常

> 来源：GitLab issue #1（`ready-for-agent`），经 `/issue-loop` 处理。分支 `feature/v2/issue-1-glass-macos`。

## 问题现象

macOS 上打开页面，问答输入框（`PromptInput`）的液态玻璃折射区域**不与输入框药丸完全重合**：中间是玻璃折射、边缘透明（附截图为证）。

## 根因

问答输入框用 `GlassSurface`（react-bits 的 SVG 位移滤镜方案，`backdrop-filter: url(#svg)` + `feImage`/`feDisplacementMap`）。组件本已对 **Safari / Firefox** 做了「回退到 CSS `backdrop-filter` 磨砂玻璃」的能力探测（`supportsSVGFilters()` 返回 `false` → 走 `.glass-surface--fallback`）。

漏网的是 **macOS 上的 Chromium（Chrome / Edge，多为 Retina）**：`isWebkit = /Safari/ && !/Chrome/` 对它为 `false`，于是走 SVG 位移滤镜路径。而该路径在 macOS/Retina 上位移图与元素错位，产生「中间玻璃、边缘透明」的乱象（截图里的折射扭曲即 SVG 路径特征，非纯 blur 回退）。

## 修法（最终形态）

`GlassSurface.tsx` 的 `supportsSVGFilters()` 增加 macOS 判定，与既有 Safari/Firefox 一并回退：

```ts
const isMacOS = /Macintosh|Mac OS X/.test(navigator.userAgent);
if (isWebkit || isFirefox || isMacOS) return false;
```

- macOS 全部走 `.glass-surface--fallback`（CSS `backdrop-filter: blur() saturate() brightness()`）——作用在元素自身、随 `border-radius` + `overflow:hidden` 裁切，**与药丸完全重合**，不会错位。
- 非 macOS（Windows/Linux Chromium）保留原 SVG 折射效果，行为不变。
- 复用组件已有、已测试的回退分支，**零新增机制**，风险面最小。

## 取舍（交 MR 评审的人定夺）

macOS 由「SVG 折射玻璃」降级为「CSS 磨砂玻璃」——仍是液态玻璃观感，但少了边缘折射色散。换来的是跨浏览器一致、与输入框严丝合缝。若要在 macOS 保留折射，需另做 DPR 感知的位移图重建，成本与回归风险都更高，不在本次范围。

## 验收

- [x] 保证液态玻璃效果正常显示（macOS 走对齐的磨砂玻璃）
- [x] 确保不同浏览器上液态玻璃效果正常显示（Safari/Firefox/macOS-Chromium 统一走对齐回退；其余保留折射）
- [x] 相关单测通过、lint 与 build 绿
- [ ] **macOS 上视觉核验**（loop 无法在 macOS 渲染，留 MR 评审人工确认）

## 影响范围

仅 `src/components/ui/GlassSurface/GlassSurface.tsx` 一处能力探测；不改样式表、不改 `PromptInput` 用法。其它使用 `GlassSurface` 的位置（若有）在 macOS 同样转为回退，行为一致。
