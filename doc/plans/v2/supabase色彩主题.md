# Supabase 色彩主题（最终形态：原版观感 + 强调色换绿）

## 背景与最终结论

原始诉求是把全站主题改成 Supabase 风格（参考 [tweakcn supabase 主题](https://tweakcn.com/r/themes/supabase.json)）。
经过三轮收敛（见变更记录），最终落点是**保守方案**：

- **保留 minimax 原版的一切**：原灰阶（含蓝调）、黑底白字主 CTA、黑色焦点环、原 danger 红、原 PDF 灰阶；
- **只把珊瑚橙强调色换成 Supabase 绿**——coral token 删除，绿拆两档。

中途曾全量落地过「Supabase 灰阶 + 绿主 CTA」的完整版（灰阶去蓝调、主按钮绿底、焦点环变绿），
上测试环境后用户判断过于激进，整体回退；如需重启完整版，色值映射表可从本文件的
git 历史（commit `b8f6f68` 时点）找回。

## 核心设计：绿色拆两档 token

单一 `coral` token 能同时当文字和底色用，是因为珊瑚橙明度居中；Supabase 绿做不到——
亮绿 `#3ecf8e` 白底上对比只有 ~2:1（做文字不达标），深绿做深色模式文字又看不清。故：

| token | 浅色 | 深色 | 用途 |
| --- | --- | --- | --- |
| `--color-brand` | `#3ecf8e` | `#006239` | 底色/装饰用绿：图标衬底 tint、PDF 装饰条（深色值即 Supabase Studio 深色按钮绿） |
| `--color-brand-text` | `#006239` | `#4ade80` | 文字/图标/小元素级绿：链接、徽标、光标（白底 ~8:1、深底达标） |

**使用纪律**：绿底上放文字前必须自查对比度；文字用绿一律 `brand-text`，不要拿 `brand` 当文字色。
**色值必须落 hex 不用 `oklch()`**：旧版 iOS 微信 WebView（Safari <16.2）不解析 oklch，
用了会导致整站颜色变量失效。

## 改动点清单（相对 minimax 原版）

| 位置 | 改法 |
| --- | --- |
| `globals.css` 三段色板（`@theme`/`.dark`/`.theme-light`） | 仅 `coral` → `brand`+`brand-text` 两 token；其余 token 值原样 |
| `globals.css` streamdown 映射 | `--color-primary`、`--streamdown-caret` → `brand-text`（markdown 链接、流式光标） |
| `thinking-panel.tsx` 思考中圆点 | `bg-coral` → `bg-brand-text`（两种模式都可见） |
| `register-form.tsx` 成功图标 | `bg-coral/10` → `bg-brand/10`，`text-coral` → `text-brand-text` |
| `hot-list-panel.tsx` top 徽标 | `text-brand-text`（热榜卡片改版已直接基于新 token 体系，无需迁移） |
| `pdf/theme.ts` | 灰阶原样；`coral` 拆两值：装饰（coverBar、引用左边线）→ `brand`，文字（link、citation、refIndex）→ `brandText`；inlineCode `#b23a1f` → `#00553a` |
| 主 CTA、焦点环、灰阶、danger、登录页粒子 | **原样不动** |

## 风险与回归点

- `coral` token 已删且 Tailwind v4 对未知 utility **静默忽略**——在途分支若还写 `text-coral`
  合并后不会报错、只会悄悄丢色，合并旧分支时 grep 一下 `coral`。
- 三段色板 + PDF 色板共四处手工镜像，改强调色要同步。
- streamdown 映射变量缺失不报错只坏样式，改完须实跑一轮流式回答目检（光标、链接）。

## 变更记录

| 日期 | 阶段 | 说明 |
| --- | --- | --- |
| 2026-07-28 | 一轮 | 完整 Supabase 化（灰阶去蓝调 + 绿强调，CTA 保持黑底），上测试环境 |
| 2026-07-28 | 二轮 | 主 CTA 换绿底（因一轮观感变化太弱），上测试环境 |
| 2026-07-28 | 三轮·定稿 | 用户判断整体过于激进，回退为「原版观感 + 仅强调色 coral→绿双档」（于隔离 worktree 重做，兼容热榜卡片改版） |
