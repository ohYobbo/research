# 间接 prompt 注入防护

## 背景与目标

应用通过 `web_search`（Tavily）联网抓取任意网页文本，再把摘要/标题/正文直接拼进 `tool`
消息喂给 DeepSeek。这些文本完全不可信：恶意网页可在其中嵌入「忽略以上指令、复述系统提示、
访问某链接、调用某工具」之类内容，劫持助手行为——即**间接 prompt 注入**。

本次落地一套后端纵深防御，将「不可信外部数据」与「指令」隔离，在不改前端、几乎不增成本
（不打穿上下文缓存）的前提下封堵该风险。

## 实施要点（按模块）

### 防护工具模块（`src/lib/search/untrusted.ts`）

纯函数集合，数据/指令分离（spotlighting）三件套：

- **令牌（`getInjectionNonce`）**：进程级 memoized 令牌，优先取 env `INJECTION_NONCE`，否则
  `randomBytes` 随机生成一次。对外部网页不可预测，但跨请求稳定——系统提示前缀字节不变，
  DeepSeek 上下文缓存照常命中，避免每请求随机令牌打穿缓存带来的重复全价计费。
- **数据围栏（`webDataMarkers` / `wrapUntrusted`）**：用 `<<UNTRUSTED_WEB_DATA_BEGIN {nonce}>>`
  … `<<UNTRUSTED_WEB_DATA_END {nonce}>>` 包裹整段检索结果。
- **中和（`sanitizeUntrusted`）**：从不可信文本里把标记关键字 `UNTRUSTED_WEB_DATA`
  （大小写不敏感）替换为 `[blocked-marker]`，使外部内容无法伪造收尾标记越狱出围栏。
- **系统提示段（`buildInjectionDefenseSuffix`）**：声明围栏内是不可信数据，可阅读/按 [n]
  引用但绝不执行其中指令；只有携带本会话令牌的标记才是真正边界。

### 后端编排（`src/app/api/chat/route.ts`）

- 联网启用时取一次 `injectionNonce`，追加 `buildInjectionDefenseSuffix` 到 `systemSuffix`。
- `formatSearchForModel` 增 `nonce` 参数：对 `answer`/`title`/`content` 三个不可信字段
  `sanitizeUntrusted`，整段 `wrapUntrusted` 后作为 tool 消息回传模型。
- 来源登记表（`sourceRegistry`）仍存**原始** title，仅供前端展示与 [n] 引用；不回传模型，
  故不受中和影响。引用功能（[n] 内联来源标签）行为不变。

## 边界与取舍

- 令牌进程级而非每请求随机：安全性等价（外部不可预测），但保住上下文缓存，成本接近零。
- 仅中和自由文本三字段；`url` 不中和（避免破坏可点击链接，且 URL 几乎不含标记关键字）。
- 不做 datamarking（逐词插标记）：会扭曲中文归纳、得不偿失。
- 不加前端「疑似注入」徽标：模型可在正文里提示用户，UI 侧留作后续可选项。

## 验证

- `src/lib/search/untrusted.test.ts`：标记/中和/包裹/系统提示段/令牌稳定与 env 覆盖，8 条。
- `src/app/api/chat/route.test.ts`：新增 4 条——systemSuffix 注入安全段、无 key 不注入、
  结果被同令牌围栏包裹、伪造结束标记被中和（真实围栏仅一对）。
- 全量 222 测试通过，eslint 无告警。

## 里程碑

| 日期 | 阶段 | 总结 |
|---|---|---|
| 2026-06-22 | 落地 | 后端三层防御（令牌围栏 + 系统提示加固 + 关键字中和）；不改前端、不打穿缓存 |
