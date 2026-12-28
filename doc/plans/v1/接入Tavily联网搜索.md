# 接入 Tavily 联网搜索 — 设计稿

> 本文是设计/规格（spec）。
> 复用 skill 系统的多轮 tool 回环，详见 [`skill系统.md`](./skill系统.md)。

## 一、目标

让模型在回答涉及**实时/最新信息**（新闻、近期事件、最新版本、当前价格或数据等）时，能联网检索后再作答，弥补 DeepSeek 训练知识截止的盲区。实现方式：复用现有 tool 回环，新增一个 `web_search` 工具，由模型**自主判断**何时调用（与 skill 命中判定一致，后端不做关键词匹配）。

四项关键决策：
1. 触发 — **模型自主**（非每轮强制；靠 system 提示 + 工具 description 调准度）
2. 搜索源 — **Tavily**（免费 1000 次/月、返回可直接喂模型的正文+摘要）
3. UI — 复用思考面板 chip，新增 `kind:"search"`，**计入**「用了 N 个技能」（多次联网搜索合并计 1）；chip 用矢量图标区分类型
4. 无 key 降级 — 未配置 `TAVILY_API_KEY` 时 `web_search` 不注册，行为与现状完全一致

## 二、数据流（与 skill 回环同构）

```
模型看到 web_search 工具（system prompt 含「实时/最新信息先检索」一句）
  → 命中发 tool_call: web_search({query})
  → route 执行 tavilySearch(query) → 结果作为 role:"tool" 消息塞回 conv
  → 下一轮模型读到搜索结果作答（或再次检索）
  → 全程发 SSE skill 帧(kind:"search") 驱动前端「联网」chip（Globe 图标）
未命中 → 不发 tool_call，直接作答，不联网
```

## 三、模块与改动

### 新增 `src/lib/search/tavily.ts`
- `tavilySearch(query, { signal?, fetchImpl? })`：POST `{baseUrl}/search`，`Authorization: Bearer <key>`，body `{ query, search_depth, include_answer:true, max_results }`
- 返回**给模型读的格式化文本**：`【摘要】`（Tavily answer）+ `【来源】` 编号列表（标题 / url / 正文片段）；空结果回「未找到相关网页结果」
- env：`TAVILY_API_KEY`（必填）、`TAVILY_SEARCH_DEPTH`（默认 `basic`）、`TAVILY_MAX_RESULTS`（默认 `5`）、`TAVILY_BASE_URL`（默认 `https://api.tavily.com`）
- 无 key / 非 200 / 网络异常 → 抛 Error，由 route 兜底成 error 帧 + tool 错误消息（让模型可自行恢复）
- `fetchImpl` 可注入，便于单测

### `src/app/api/chat/route.ts`
- 新增 `WEB_SEARCH_TOOL`（参数仅 `query`）
- **工具注册解耦**：`tools = [...(有 skill? load_skill/read_skill_file), ...(有 TAVILY_KEY? web_search)]`，使联网在零 skill 时也可用
- system 提示：仅当 `web_search` 注册时，追加联网检索指引段（含「本次最多检索 N 次」自限提示）
- 循环内新增 `c.name === "web_search"` 分支：解析 `query` → 发 `loading` 帧(kind:search) → `tavilySearch` → push tool 结果 → 发 `loaded`/`error` 帧
- **次数上限**：请求级计数 `webSearchCount`，达 `maxWebSearch`（env `TAVILY_MAX_SEARCHES`，默认 5）后拦截后续 web_search —— 不联网、不发 chip，回一条限额 tool 消息让模型用已有信息收尾（软提示 + 硬拦截双保险）

### 前端
- `SkillState.kind` / `AiEvent.skill.kind` 联合扩为 `"skill" | "reference" | "search"`
- `skill-chips.tsx`：search chip 用 Globe 矢量图标（Lucide）、实线边、query 截断显示（title 存全文）
- `thinking-panel.tsx`：计数为「真实技能逐个计 + 联网搜索（无论几次）合并计 1 + reference 不计入」
- `use-agent.ts`：skill 帧通用累积逻辑无需改

## 四、配置

`.env.example` 增加：
```
TAVILY_API_KEY=
TAVILY_SEARCH_DEPTH=basic
TAVILY_MAX_RESULTS=5
TAVILY_MAX_SEARCHES=5   # 单次问答内 web_search 执行次数上限（默认 5）
```
key 填到 `.env.local`（gitignore，不提交）。

## 五、测试策略

| 模块 | 单测覆盖 |
|---|---|
| `lib/search/tavily` | 请求体正确（/search、Bearer、默认参数）、answer+来源格式化、空结果、无 key 抛错、非 200 抛错、env 覆盖档位/数量 |
| `api/chat` | 有/无 key 的工具注册、web_search 触发检索并追加 tool 结果、错误路径发 search error 帧、达上限后拦截（只搜 N 次 + 回限额 tool 消息 + 不发 chip）、prompt 含上限提示 |
| `components/skill-chips` | search chip 渲染（Globe 图标 data-icon、data-kind、截断 + title 全文） |
| `components/thinking-panel` | search 合并计 1（多次搜索不重复累加）、reference 仍不计入 |

有 key → Playwright 真机联调：问一个「最新/实时」问题，验证联网 chip（Globe）出现 + 回答含新信息 + 计数 +1（多次搜索仍只 +1）；问纯知识问题验证不触发联网。

## 六、风险与取舍

| 风险 | 应对 |
|---|---|
| Tavily 海外 API 服务器可达性 | 有 key 默认可达；不通再配 `TAVILY_BASE_URL` 代理 |
| 触发准度依赖 prompt | 明确的 system 提示 + 工具 description（实时类才调、知识/推理类不调）|
| 免费额度（1000 次/月）耗尽 | `basic` 档每次 1 credit；后续可加缓存/计数告警 |
| 搜索结果污染上下文 | 仅「仅本轮」生效，不写回历史（沿用 skill 语义）|
| 英文资料导致思考过程中英混杂 | system prompt 强制「无论资料何种语言，思考与回答一律用简体中文」+ 联网指引段再叮一句；非 API 硬开关，强引导但非 100% |

## 七、变更记录

| 日期 | 阶段 | 总结 |
|---|---|---|
| 2026-05-29 | 设计 | 确认 Tavily + 模型自主触发 + chip 计入 + 无 key 降级；复用 skill tool 回环 |
| 2026-05-29 | 实现 | 完成 src/lib/search/tavily.ts + route.ts 注册 web_search（解耦于 skill）+ 前端 search chip（🔍、计入计数）。新增 12 条单测（共 112 绿），tsc/eslint 通过。Playwright 真机联调：正向（模型自主发起 3 次检索、🔍 chip 计入、回答带来源链接）/ 反向（纯知识题不触发联网）均通过 |
| 2026-05-29 | 部署 | CI 接入：test 分支 .gitlab-ci.yml 在 deploy 阶段把 TAVILY_API_KEY 写入 cur/.env.production（standalone 运行时加载）。需在 GitLab CI/CD Variables 配 TAVILY_API_KEY（TAVILY_SEARCH_DEPTH/MAX_RESULTS/BASE_URL 可选，代码有默认值）；未配则 web_search 不注册、行为同现状 |
| 2026-05-29 | 优化 | 计数与图标收敛：联网搜索无论几次合并计 1（真实技能仍逐个计、reference 不计入）；chip 标记改用 Lucide 矢量图标（引入 lucide-react）替代 emoji —— 技能 Sparkles / 联网 Globe / 补充 CornerDownRight，状态 loaded→Check、error→TriangleAlert，loading 仍用 animate-pulse 不引旋转（防抖动）。+2 单测（共 114 绿）。详见 skill系统.md 同日「优化」行 |
| 2026-05-29 | 优化 | web_search 次数上限：新增 env `TAVILY_MAX_SEARCHES`（默认 5），单次问答内请求级计数 `webSearchCount`，达上限后拦截后续检索（不联网、不发 chip、回限额 tool 消息让模型用已有信息收尾），并在 system 提示写入「最多检索 N 次」供模型自限。单位为「单次问答」（后端无状态、跨轮历史不带 tool 调用，整会话累计无法干净后端强制）。+1 单测（共 115 绿） |
| 2026-05-29 | 优化 | 思考过程强制中文：英文检索资料会让 reasoning 中英混杂。加强 `deepseek.ts` 基础 system prompt（无论资料何种语言，思考与回答都必须用简体中文，专有名词可保留原文）+ 联网指引段补一句「检索结果常为英文，转用中文表述」。reasoning 语言无 API 硬开关，强引导但非 100%。+1 单测（共 116 绿） |
