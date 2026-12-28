# issue #7 · 移动端触屏侧边栏会话操作入口（方案 A）

> loop engineering 自动流产出。承接 #6（MR !5）。用户已在 #7 评论选定**方案 A**。target：`feature/v2/main`。

## 问题

#6 把侧栏会话行的重命名/删除改成 hover 才淡入、静止不占位。桌面达标，但 Tailwind `group-hover:` 只在 `@media (hover: hover)` 生效——**触屏无 hover**，操作区恒 `opacity-0 pointer-events-none`，抽屉里触屏无法改名/删除（点行只会导航）。

## 方案 A（用户选定）

触屏（`@media (hover: none)`）下操作按钮**常显 + 占位 + 可点**；桌面（hover 设备）**保持 #6 行为字节不变**（绝对定位覆盖、hover 淡入、tail 渐变、键盘可达）。

**实现**：#6 的桌面样式作为 base 保留不动，仅给操作区 `div` **叠加** `@media (hover: none)` 覆盖：

| 覆盖项 | 值 | 作用 |
| --- | --- | --- |
| position | `static` | 从绝对定位重回流内 → 按钮占位，`flex-1` 标题自动缩短、超出省略 |
| opacity | `100` | 常显（无 hover 可依赖） |
| pointer-events | `auto` | 可点（按钮继承） |
| background | `none` | 去掉 tail 渐变（流内无需遮罩；否则透明行底上会露 hairline 色块） |
| padding-left | `1`（从 `pl-8`） | 去掉渐变淡出留白 |

标题 `<Link>` 无需改：桌面 `flex-1` 占满；触屏操作区回流后 `flex-1` 自动让位。base（桌面）类保持不变 → #6 已验证路径零回归。

### 为何不改 DOM 结构 / 不用 JS 判定

纯 CSS 媒体查询分支即可，SSR 安全、无水合分歧、无 JS 平台判定（符合 conventions #1 精神）。桌面与触屏是互斥媒体，不会同时应用、无态间跳变。

## 验证

- vitest 全量（jsdom 无媒体查询/布局，触屏分支测不了，但既有交互测试须保持绿）。
- eslint 改动文件 + `next build`（**注意**：arbitrary variant `[@media(hover:none)]:` 编译失败会被静默丢弃、build 仍绿 → 必须查生成 CSS 是否真含该媒体规则，或用 Playwright 实证）。
- **Playwright 设备仿真**：
  - 桌面（fine pointer + hover）：复验 #6 行为不回归（静止不占位、hover 淡入）。
  - 移动（`is_mobile+has_touch` → chromium 上报 `hover:none, pointer:coarse`）：开抽屉，断言操作区 `position=static / opacity=1 / pointer-events=auto`、按钮可见可点、标题占宽缩短。明暗双色截图。

## 里程碑

| 日期 | 阶段 | 一句话 |
| --- | --- | --- |
| 2026-07-14 | 实现 | 操作区叠加 `@media(hover:none)` 覆盖：触屏常显占位、桌面保持 #6 |
