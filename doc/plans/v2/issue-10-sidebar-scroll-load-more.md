# issue #10 · 侧边栏对话列表滚动加载更多

> GitLab issue：`datahub/research#10`　分支：`feature/v2/issue-10-sidebar-scroll-load-more`
> 前置方案：`会话列表分页.md`（keyset 游标 + 每页 30 + 「加载更多」按钮），本次把翻页动作从**点击**换成**滚动**。

## 背景

侧栏会话列表已有分页，但取下一页要用户点一次底部的「加载更多」。这一下点击既不符合列表类界面的
主流预期，也让「往下翻历史」这件连续动作被切成一段一段。issue 要求：滚到底自动加载。

## 验收标准（来自 issue）

| # | 验收点 |
| --- | --- |
| 1 | 对话列表滚动自动加载更多内容 |
| 2 | lint / test / build 绿 |

**自拟假设**（issue 未写，实现按此收敛，待评审确认）：

- 常态下**移除**「加载更多」按钮——issue 说「不要点击加载更多」，理解为常规路径不再需要点击。
  只保留一条手动兜底：**自动加载失败后**给一条「加载失败，点击重试」，否则失败即等于
  「更早的会话再也看不到」。
- 加载中的占位用**骨架屏**而非 Spinner：按钮没了，这块就从「按钮动作态」变成了列表的加载态，
  按 `conventions.md #3` 该走骨架屏（`Skeleton rows={2}`）。
- 分页参数、页大小（30）、失败 toast 文案、refresh 重置回第一页——**全部沿用**，本次不动。

## 方案

### 触发机制：IntersectionObserver 哨兵（而非 scroll 事件算距底）

列表末尾挂一个哨兵元素，用 `IntersectionObserver` 观察它相对**滚动容器**（`root`）的可见性，
进入视口即取下一页。`rootMargin: 200px` 做提前量——滚到底之前就开始取，正常网速下数据先到、
用户感知不到等待。

不用 `scroll` 事件算 `scrollHeight - scrollTop - clientHeight`（项目 `use-scroll-to-bottom.ts` 的路子）
的原因：那条路要自己节流，且内容增长时得靠 ResizeObserver 补算；IO 由浏览器调度，只在可见性
真的变化时回调，代码更少也更准。

**关键细节 —— 「容器没被填满」必须能反复触发**：IO 只报**变化**。若一页加载完哨兵仍在视口内
（侧栏很高 / 每页条目很矮），它没有新的「变化」可报，用户滚到底也不会再触发，翻页就此卡死。
解法是把 `enabled` 做成开关：`enabled = hasMore && !loadingMore && !error`，加载期间断开、
加载完重新 `observe()`——IO 对**新 observe 的目标**会立即回一次当前可见性，于是自动续上下一页，
直到哨兵被推出视口或 `hasMore` 转 false。

### 自动化带来的新风险（点击时代不存在或不致命，必须堵）

「用户点一下」变成「浏览器自己循环」之后，原本无害的边界会变成连环打接口或数据错乱：

| 风险 | 触发条件 | 处置 |
| --- | --- | --- |
| 接口连环打 | 加载失败后哨兵仍在视口 → 重试 → 再失败 → …… | 失败即**停自动**（`loadMoreFailed`），改挂「加载失败，点击重试」，由用户决定再来一次 |
| 游标原地打转 | 某页返回的条目**全被 id 去重滤掉** → 渲染列表没变 → 从「渲染列表最后一项」取的游标还是上一个 → 无限请求同一页 | 游标改从**本次返回页的最后一条**推进（`cursorRef`），与渲染结果解耦 |
| 空转 | 接口返回空 `items` 但 `hasMore=true` | `hasMore = page.items.length > 0 && page.hasMore`，空页直接收尾 |
| 并发 | IO 可能在同一帧连报两次，此时 `loadingMore` 这个 state 还是旧值 | 重入护栏用 `loadingRef`（ref 是同步的） |
| **首页失败后自动翻出更早的页** | refresh 拉首页失败原本只 `setItems([])`，留下 `hasMore=true` + 陈旧游标 → 空列表让哨兵直接进视口 → 用旧游标翻出第 31 条起的更早页。用户拿到一份**缺了最新一整页**的历史，且毫无提示 | 失败时一并 `setHasMore(false)` + 清游标 |
| **陈旧翻页响应污染刷新结果** | 翻页在途时 `refreshKey` 自增，陈旧响应回来盖掉 items / 游标 / `hasMore`；最毒的是把刷新后的 `hasMore` 关死 → 哨兵被撤、本次会话再也翻不动 | 代次 `genRef` + 游标身份**双判**（见下） |
| **请求悬挂** | supabase-js 的 fetch 无 timeout 也无 abort；一旦挂住，`loadingRef` 永远为 true → `enabled` 恒 false → observer 不再重连 → 自动加载静默停摆，而重试按钮只在失败态出现，用户毫无出路 | 翻页请求包 10s 显式超时（`app/CLAUDE.md` 跨项目规范 #1），超时按失败处理落到重试按钮 |

**为什么代次不够、要加游标身份**：`genRef` 在 refresh 的 effect 体里**同步**自增，而 `loadMore`
在**被调用时**才取快照。于是只挡住了「loadMore 先发、refresh 后起」一个方向；反过来
「refresh 请求已在途（代次已是新值）、用户此刻才滚到底」时，`loadMore` 拿到的就是新代次，
陈旧响应照单全收——上面两条风险从另一侧原样复活。故判据是
`gen !== genRef.current || cursorRef.current !== cursor`：`cursorRef` 只被 refresh 的 then/catch
与 `loadMore` 自己的成功分支写，而 `loadingRef` 保证同一时刻只有一个 `loadMore`、此刻尚未写它，
所以「取回来时游标已不是我发请求时那个」⇔「期间 refresh 落地过」，精确且不误杀。

### 哨兵的高度与可达性

空闲时**不铺骨架**——只要 `hasMore` 为真就铺等于摆一个假加载态，且 `.skeleton-bar` 的扫光动的是
`background-position`（触发 paint），会常驻空转。但它**也不能塌成 0 高**：零面积的 target 在部分
实现里 `isIntersecting` 恒 false，自动加载直接失效。故容器固定占 64px（两行骨架 60px + `pt-1`），
加载时骨架**原地填入**——实测空闲/加载都是 64px、零回流；不预留的话，已滚到底的用户会被新增
高度把加载态挤到折叠线以下。

读屏这条也要补：骨架是 `aria-hidden` 的，没有别的信号会让 SR 用户知道「下面还有」，
故哨兵挂 `role="status" aria-live="polite"`，加载中给一句 sr-only 的「正在加载更多会话」。

### 不做环境兜底

早先写过「无 `IntersectionObserver` 则退回按钮」，**已删**：Next 16 默认构建目标是
`chrome/edge/firefox 111 + safari 16.4`（`MODERN_BROWSERSLIST_TARGET`，本项目无 browserslist 覆盖），
而 IO 自 Chrome 51 / iOS 12.2 就有——老到没有 IO 的引擎连这个包都解析不了，分支不可达，
留着反而把 issue 明确要求去掉的按钮又塞回代码里。同理不用 `Array.prototype.at`（iOS 15.4+），
游标改下标取值。

## 改动清单

| 文件 | 动作 |
| --- | --- |
| `src/components/layout/use-infinite-scroll.ts` | 新增。哨兵 + IO 的通用 hook（`rootRef` / `targetRef` / `enabled` / `onReachEnd` / `rootMargin`），最新回调用 ref 持有以免重连 observer |
| `src/components/layout/use-infinite-scroll.test.ts` | 新增。observe/disconnect 时机、`isIntersecting` 才回调、`enabled` 开关、回调换新不重建 observer、无 IO 环境不抛 |
| `src/components/layout/conversation-list.tsx` | 滚动容器加 ref + testid；`<ul>` 后挂哨兵（加载中铺骨架 / 失败挂重试）；`loadMore` 加游标 ref、重入 ref、代次 ref、失败态、空页收尾；refresh 失败一并停翻页；删除「加载更多」按钮 |
| `src/components/layout/conversation-list.test.tsx` | 两条按钮用例改写为哨兵用例，新增 6 条：接线（root/target）、并发、失败停机+重试、整页去重推进游标、骨架仅加载时出现、refresh 失败停机、refresh 竞态 |
| `vitest.setup.ts` | 加 `IntersectionObserver` 最小桩（jsdom 没有），与既有 `ResizeObserver` 桩同形 |

## 已知缺口（本次有意不做）

- **首页拉取失败仍是静默的**：`setItems([])` → 显示「暂无历史记录」，无 toast、无重试入口。
  这是本次之前就有的行为（本次只补上「顺带停掉翻页」），改成「保留旧列表 + 提示 + 重试」
  属于 issue #10 之外的 UX 变更，宜另开 issue。

## 验证

- `vitest run`：97 文件 / 886 例全绿（原 881）。六处护栏（代次+游标双判、首页失败停机、
  root/target 接线、骨架跟随 loadingMore、翻页超时）逐条做过**变异验证**——手工改坏后
  对应用例必红，确认不是空断言。
- **一处自造闪测已定位并修掉**（不是既有闪测）：`waitFor(() => 列表文字出现)` 只等到 DOM 提交，
  而假 IntersectionObserver 是在 effect 里创建的，机器负载高时 effect 还差一拍 →
  `lastIO()` 为 `undefined` → 「同一帧内连触发两次」偶发红（约 8 次全量里 2 次）。
  修法：加 `waitForObserver()`（等「最后一个实例存在且未断开」）并在所有触发点前调用；
  fake timers 那条用例不能用 `waitFor`（与假时钟同用会挂死），改用确定性断言。
  修后全量连跑 6 次、单文件连跑 8 次，零波动。
- `eslint` 改动文件：0 error（仅 `conversation-list.test.tsx:25` `_prefetch` 既存 warning）。
- `next build`：通过（worktree 内走 `--webpack` 回退，见 memory `concurrent-session-worktree`）。
- 真实浏览器（playwright，明暗双主题各一遍，测试号 33 条会话 = 30 + 3）：

  | 断言 | 实测 |
  | --- | --- |
  | 首屏条数 / 有无「加载更多」按钮 | 30 条 / 无 |
  | 哨兵位置 | 紧接最后一项（item bottom 1350 → 哨兵 top 1350），在滚动容器内 |
  | **只滚动、不点击** 后的条数 | 30 → 33，哨兵消失 |
  | 空闲 vs 加载中哨兵高度 | 64px vs 64px（零回流），加载中骨架在视口内 |
  | 无障碍 | `aria-live=polite` + sr-only「正在加载更多会话」 |

## 变更记录

| 日期 | 阶段 | 一句话 |
| --- | --- | --- |
| 2026-08-04 | 实施 | 「加载更多」按钮 → IO 哨兵自动翻页，配六条自动化风险护栏 + 失败手动重试 |
| 2026-08-04 | 对抗评审 R1 | 修 3 条 major（首页失败停机 / refresh 代次守卫 / 骨架假加载态），删不可达的无 IO 兜底分支，补无障碍与接线断言 |
| 2026-08-04 | 对抗评审 R2 | 代次守卫只挡住一个交叠方向，补游标身份双判；翻页请求补 10s 显式超时；修一条空断言用例 |
| 2026-08-04 | MR !9 评审 | 用户「同意」；已知缺口按要求另开 issue #11；顺带定位并修掉本次自造的闪测（等 DOM 不等 effect） |
