# middleware 细节

> 分支：`feature/v2/middleware细节`
> 背景：P2 待办（`doc/待办事项.md`）。已登录访问 /login 的 redirect 未拷贝可能刚刷新的会话 cookie（窄窗口偶发登出）；API 路径未登录返回 307 而非 401，客户端不易分辨。

## redirect 拷贝会话 cookie（`src/lib/supabase/middleware.ts`）

- 两处重定向（未登录→/login、已登录访问 /login→/）统一走 `redirectTo`：把 `supabaseResponse` 上的 cookie 全量拷到重定向响应。
- 根因：`getUser()` 触发 token 轮换时新 token 经 `setAll` 只写在 supabaseResponse 上，裸 `NextResponse.redirect` 会丢弃它——浏览器继续持有已被轮换掉的旧 token，下次刷新失败即偶发登出。

## API 未登录 401

- `/api/*` 未登录返回 `401 {"error":"未登录"}` 而非 307 跳登录页：fetch 调用方拿到可辨的未登录信号，不再收到一坨登录页 HTML。各 API 路由自身的 401 校验仍在（双保险）。

## 测试要点

- 新增：`/api/*` 未登录 → 401 JSON 不重定向；重定向响应拷贝 supabaseResponse 的 cookie。
- mock 升级：NextResponse 桩补 `json`，next/redirect 响应桩补 `cookies.getAll/set`。

## 变更记录

| 日期 | 阶段 | 总结 |
| --- | --- | --- |
| 2026-07-03 | 一次落地 | redirectTo 统一构造 + API 401，middleware 6 例全过 |
