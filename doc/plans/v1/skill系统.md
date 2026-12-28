# 项目内置 CC 风格 Skill 系统 — 设计稿

> 本文是设计/规格（spec）。
> 关联：DeepSeek 接入 [`接入deepseek大模型与agent.md`](./接入deepseek大模型与agent.md)、思考与 Markdown 修复在 v1 主分支历史。

## 一、目标

在本项目内置一套 cc 同款 Skill 机制：开发者把静态的 `SKILL.md` 文档放进项目仓库，agent 自动识别并在用户问题需要时通过 tool 调用按需把对应 skill 内容加载到当前对话上下文，模型据此作答。前端在思考面板内可视化技能加载状态。

四项确认决策：
1. 加载机制 — **目录注入 + tool 按需加载**（cc 同款）
2. 持久性 — **仅本轮生效**（下一轮再问需 re-load）
3. 一轮加载 — **可多个**（连续多次 tool call）
4. UI — **思考面板内显示 skill chip**

## 二、Skill 文件约定

```
skills/                              ← 项目根，运行时扫描
├── README.md                        ← 目录约定与示例说明（不被加载）
└── <skill-slug>/
    ├── SKILL.md                     ← 必含；被触发时整篇加载
    └── references/                  ← 可选；CC 风格补充材料，按需加载（read_skill_file）
        └── <xxx>.md                 ← 仅 references/ 下的 .md 可被模型读取
```

> references 是 CC 风格的「渐进式披露」：把不必每次都进上下文的细则/长表/示例放进 `references/`，SKILL.md 正文里写明引用，模型按需用 `read_skill_file` 单独拉取。详见下文「references 补充材料（按需加载）」。

`SKILL.md` YAML 前置：

```markdown
---
name: <kebab-case-slug>
description: 触发条件 + 能力，单行，<= 140 字
---

# 标题

正文 markdown ...
```

校验规则：
- `name`、`description` 必填；缺任一字段视为非法
- `name` 必须等于目录名（防错配）
- frontmatter 必须以 `---\n` 起、`---\n` 收
- 非法 skill 在服务端启动扫描时**跳过**（console.warn 提示，不阻塞）

## 三、加载机制

### 命中判定与 prompt 注入全过程（逐步）

> 核心认知：**「命中判定」不是后端做关键词/规则匹配，而是模型自主决策**。后端只做两件事——把「技能目录」喂给模型、把模型点名要的 `SKILL.md` 全文塞回对话。命中质量完全取决于 `description` 写得准不准，代码里没有任何匹配逻辑。

```
阶段 0  扫描目录建候选清单（loadSkillCatalog, catalog.ts）
  /api/chat 收到 messages
  遍历 skills/ 每个子目录的 SKILL.md → 解析 frontmatter → 校验
    name/description 必填、name===目录名；非法者 console.warn 跳过
  产出 catalog = [{name, description, dir}]

阶段 1  只注入「名字 + 一句话描述」到 system prompt（不是全文）
  buildSystemSuffix(catalog)：每条拼成 "- name — description"
  追加到 system prompt 末尾，形成「## 可用技能（Skills）」段
  同时把 load_skill 工具注册进 tools
  → 此刻模型只看到目录，看不到任何 SKILL.md 正文（渐进式披露，省 token）

阶段 2  模型做命中判定（发生在 LLM 内部，第一轮 streamDeepSeek）
  模型读 system 技能清单 + 用户问题，自主语义判断：
    命中  → 输出流里发起 tool_calls：load_skill({name:"research"})，可一次多个
    未命中 → 直接产出 reasoning_content + content 正常作答，无 tool_calls

阶段 3  流式分流与累积（deepseek.ts）
  同一条 stream 三类 delta 分流：
    reasoning_content → thinking 事件
    content           → answer 事件
    tool_calls[index] → 按 index 累积分片的 id/name/arguments
  stream 结束：若累积出 tool_calls，发 tool_call_complete{calls, reasoningContent}；再发 done

阶段 4  后端处理 tool_calls —— 这一步才是真正「加入 prompt」（route.ts 多轮循环，上限 MAX_TOOL_ROUNDS=16）
  收 tool_call_complete → 收集 calls + reasoningContent
  收 done → 标记 sawDone；其余事件直通前端（tool_call_complete 不下发）
  轮末判断：
    calls 为空  → 未命中或已答完 → 发 done，break
    calls 非空  → 命中，加载：
      1) 先 push 模型本轮 assistant 消息：{content:"", reasoning_content, tool_calls}
         （OpenAI 协议要求 tool 结果前必须有对应 assistant tool_calls 消息；
          且 DeepSeek thinking 模式要求 reasoning_content 一并回传，否则下一轮 400）
      2) 逐个 call：
           发 skill:loading 帧（前端 chip 出现）
           readSkillContent(root, name)：再次白名单校验 name∈catalog（防路径越权），读 SKILL.md 全文
           把全文作为 {role:"tool", tool_call_id, content:<全文>} push 进 conv  ← 「加入 prompt」就在这里
           发 skill:loaded 帧（chip 变 ✓）；读失败发 skill:error
      3) continue 进入下一轮
  下一轮：conv 已带 [..., assistant(tool_calls), tool(SKILL全文)]，再次调用模型；
         模型这时「看到了」全文，据此作答（或再 load 别的 skill）
  超 MAX_TOOL_ROUNDS：发 error「工具加载次数超限」

阶段 5  前端可视化 + 仅本轮语义
  api-client 解析 SSE skill 帧 → AiEvent
  useAgent：loading 追加 chip，同名 loaded/error 原地更新
  历史写回只保留 user + 最终 answer，丢弃 assistant tool_calls / tool 消息
  → 下一轮 conv 不含 SKILL 全文，需要时模型重新 load，即「仅本轮生效」
```

**两个最容易误解的点：**
1. **「加入 prompt」≠ 改 system prompt。** system prompt 自始至终只有目录（name + description）；SKILL.md 全文是作为 `tool` 消息追加到对话**末尾**，下一轮模型自然读到。
2. **命中靠模型不靠代码。** 后端无任何关键词匹配；要让某 skill 更容易/更准被触发，改的是它 frontmatter 里的 `description`（触发线 + 能力），不是改代码。

### 系统提示注入
每次 `/api/chat` 请求开始时调用 `loadSkillCatalog()` 扫描目录，把目录信息追加到 system prompt 末尾：

```
## 可用技能（Skills）
当用户问题涉及以下能力，请通过 load_skill 工具加载完整 SKILL 内容后再回答；
可在同一轮内连续加载多个。

- code-review-rules — 项目代码审查规则与重点
- ad-monitor-dataset — 广告监测数据集结构说明
```

### Tool 注册
向 DeepSeek（OpenAI 兼容）注册 `load_skill` 函数工具：

```json
{
  "type": "function",
  "function": {
    "name": "load_skill",
    "description": "加载指定名称的 SKILL.md 全文到当前对话上下文",
    "parameters": {
      "type": "object",
      "properties": { "name": { "type": "string", "description": "Skill 的 kebab-case 名称" } },
      "required": ["name"],
      "additionalProperties": false
    }
  }
}
```

### 多轮 tool 回环
`/api/chat` 改为多步循环，每轮调用模型；若模型返回 tool_calls，服务端读取对应 SKILL.md 全文作为 tool_result 追加到 `messages` 后继续，直到模型给出最终回答或达到上限（默认 `MAX_TOOL_ROUNDS=16`）。

```
loop:
  发起 chat.completions.create(stream:true, tools:[load_skill])
  消费 stream：
    delta.reasoning_content → SSE { type: "thinking", delta }
    delta.content           → SSE { type: "answer", delta }
    delta.tool_calls[i]     → 服务端按 index 累积 id/name/arguments
  stream 结束时：
    若累积出 tool_calls：
      对每个：
        SSE { type:"skill", name, status:"loading" }
        校验 name ∈ catalog（白名单，防路径注入），读 SKILL.md 全文
        追加 assistant 消息（含 tool_calls）+ tool 消息（tool_call_id + content）
        SSE { type:"skill", name, status:"loaded" } 或 "error"
      continue 循环
    否则：
      SSE { type:"done" }；break
循环次数超 MAX_TOOL_ROUNDS：
  SSE { type:"error", message:"工具加载次数超限" }；break
```

### 持久性 = 仅本轮
- 服务端：tool round 中累积的 assistant tool_calls 消息 + tool 消息只存在于当前请求的 messages 数组中（请求结束随之释放）。
- 客户端：`useAgent` 在本轮成功结束后写回历史时**只保留** `{role:"user", content}` 和 `{role:"assistant", content: 最终 answer}`，丢弃任何 tool 相关消息（实现"仅本轮"语义）。
- 副作用：下一轮再问类似问题时，模型仍需自主决定是否再次 `load_skill`；若 description 触发线明确，仍会被正确加载。

### references 补充材料（CC 风格按需加载）

让一个 skill 的细则/长表/示例集放进 `references/`，只在需要时才进上下文（渐进式披露）。

**第二个工具 `read_skill_file`**
```json
{
  "type": "function",
  "function": {
    "name": "read_skill_file",
    "description": "读取已加载 skill 目录下的补充文件全文。仅当 SKILL.md 正文引用了某个 references/*.md 且确需其细节时调用",
    "parameters": {
      "type": "object",
      "properties": {
        "skill": { "type": "string", "description": "skill 的 kebab-case 名称（必须来自系统提示中的列表）" },
        "path":  { "type": "string", "description": "相对 skill 目录的路径，必须以 references/ 开头且为 .md，如 references/fields.md" }
      },
      "required": ["skill", "path"],
      "additionalProperties": false
    }
  }
}
```

**流程**：模型 `load_skill` 拿到 SKILL.md 全文 → 读到正文里「详见 `references/xxx.md`」→ 自主决定是否 `read_skill_file({skill, path})` → 服务端 `readSkillFile()` 校验后返回该文件全文作为 tool 消息 → 下一轮模型据此作答。发现靠作者（SKILL.md 正文自行引用），后端**不**自动列清单。

**安全（多重沙箱，`readSkillFile()`）**：
1. `skill` 必须 ∈ catalog（白名单）。
2. 收紧：`path` 解析后必须落在 `<skill>/references/` 内——绝对路径、`..` 逃逸、references 之外一律拒绝。
3. 收紧：仅允许 `.md` 文件。
4. 目标必须是存在的普通文件，否则报错。

**轮次**：`MAX_TOOL_ROUNDS` 已从初始的 4 逐步提升到 **16**，给「SKILL + 多个 reference + 联网搜索」留足回合；超限仍发 `工具加载次数超限` error 兜底。

**区分 skill 与 reference**：`skill` SSE 帧新增 `kind: "skill" | "reference" | "search"`（缺省按 skill；`search` 见下文联网搜索）。reference 帧 `name = "<skill>/<path>"`（唯一键 + 可读）。前端 `kind==="reference"` 的 chip 用 CornerDownRight 图标 + 虚线边区分，且**不计入**「用了 N 个技能」。chip 的类型/状态标记统一用 Lucide 矢量图标（见同日「优化」行）。

### 持久性补充：references 同样仅本轮
reference 的 tool 消息与 skill 一样只存在于当前请求的 `conv`，不写回 `useAgent` 历史；下一轮需要时模型重新 `read_skill_file`。

### 同一回环承载的第三个工具：web_search（联网搜索）
这套「目录注入 + 多轮 tool 回环」是通用工具机制，不止用于 skill。联网搜索 `web_search`（Tavily）复用了**完全相同**的回环：同一 `MAX_TOOL_ROUNDS`、同一 SSE `skill` 帧（`kind:"search"`）、同样「仅本轮」语义，同样由模型自主判断是否调用（后端无关键词匹配）。与 skill 工具的唯一区别是结果来自外部 API 而非本地文件，且仅当配置 `TAVILY_API_KEY` 时才注册。设计详见 [`接入Tavily联网搜索.md`](./接入Tavily联网搜索.md)。

## 四、UI

`ThinkingPanel` 头部下方新增 skill chip 行：

```
┌─────────────────────────────────────────────────┐
│ ● 思考过程                                    ⌃ │
│   📎 code-review-rules ✓   📎 db-schema ⟳     │  ← chip 行
│ ─────────────────────────────────────────────  │
│   思考过程 markdown ...                        │
└─────────────────────────────────────────────────┘
```

折叠态：header 文案带计数 — `已思考 13.1s · 用了 2 个技能`，点开可见 chips。

Chip 三态：
| 状态 | 标记 | 视觉 |
|---|---|---|
| loading | ⟳ + name | 微脉冲透明度 0.6→1 |
| loaded | ✓ + name | 默认 |
| error | ⚠ + name | 红色描边，hover 显示 error message |

新组件 `SkillChips`（独立可测，接收 `Array<{name, status, error?}>`）。

## 五、文件结构

| 文件 | 职责 | 动作 |
|---|---|---|
| `skills/README.md` | 目录约定 + frontmatter 示例 | 新建 |
| `skills/<sample>/SKILL.md` | 示例 skill（便于联调） | 新建 |
| `src/lib/skills/types.ts` | `SkillMeta`、`SkillState`、`SkillStatus` | 新建 |
| `src/lib/skills/catalog.ts` | `loadSkillCatalog(root)`、`readSkillContent(root, name)`、frontmatter 解析 | 新建 |
| `src/lib/skills/catalog.test.ts` | 扫描器单测 | 新建 |
| `src/lib/ai/types.ts` | `AiEvent` 加 `skill` 变体；`streamChat` 签名不变 | 改 |
| `src/lib/ai/deepseek.ts` | 接受 `tools` + `toolChoice` 入参，yield `tool_call_complete` 事件；保留 thinking/answer | 改 |
| `src/lib/ai/deepseek.test.ts` | 增量 tool_calls 拼接、跨 chunk 测试 | 改 |
| `src/app/api/chat/route.ts` | catalog 注入 system；tool 多轮回环；SSE skill 帧；循环上限 | 改 |
| `src/app/api/chat/route.test.ts` | catalog 注入、tool_call 触发文件读、未知 skill 拦截、轮次上限 | 改 |
| `src/lib/ai/api-client.ts` | 解析新 `skill` SSE 帧并 yield | 改 |
| `src/lib/ai/api-client.test.ts` | skill 帧解析 | 改 |
| `src/lib/ai/use-agent.ts` | 累积 `skills` 状态；reset 清空；history 收敛（仅 user+answer） | 改 |
| `src/lib/ai/use-agent.test.ts` | skill 累加、reset、history 不含 tool | 改 |
| `src/components/ai/skill-chips.tsx` | chip 列表组件（三态） | 新建 |
| `src/components/ai/skill-chips.test.tsx` | 三态 DOM | 新建 |
| `src/components/ai/thinking-panel.tsx` | 顶部嵌 chips；折叠态 header 加计数 | 改 |
| `src/components/ai/thinking-panel.test.tsx` | 新行为补测 | 改 |
| `src/components/ai/ai-interaction.tsx` | 透传 `skills` 给 ThinkingPanel | 改 |

## 六、痛点 → 对策映射

| 关注点 | 对策 |
|---|---|
| 模型不知道有哪些 skill 可用 | 目录信息（name+description）注入 system prompt |
| 模型加载错误的 skill 名/路径越权 | `load_skill(name)` 严格白名单：name 必须 ∈ catalog；不拼接外部输入到 fs 路径 |
| tool_calls 流式增量拼接易出错 | 按 OpenAI 规范用 index 累积；单测覆盖跨 chunk 拼接、多并发 tool_calls |
| 模型陷入 tool call 死循环 | `MAX_TOOL_ROUNDS=16` 上限保护，超限返回 error |
| 用户等待感（多轮 tool 拉长延迟） | 流式发出 skill loading chip，前端立即可见 |
| skill 内容污染下一轮历史 | useAgent 写回历史时只保留 user + 最终 answer，丢弃 tool 消息 |
| skill 数量太多 → system prompt 膨胀 | 暂全量罗列；>50 个再做分页/相关性筛选 |

## 七、测试策略

| 模块 | 单测覆盖 |
|---|---|
| `skills/catalog` | 合法 / 缺 name / 缺 description / name≠目录 / 非 markdown / 子目录无 SKILL.md / readSkillContent 白名单 |
| `ai/deepseek` | 单 tool_call 跨 chunk 拼接、多并发 tool_calls 按 index 拼接、与 thinking/answer 共存 |
| `api/chat` | catalog 注入 system、tool_call 触发文件读 + 追加 messages、未知 name 返回 error、循环上限保护 |
| `ai/api-client` | skill SSE 帧解析为 `AiEvent` |
| `ai/use-agent` | skill 事件累加 / reset 清空 / history 收敛（无 tool 消息） |
| `components/skill-chips` | loading/loaded/error 三态 DOM |
| `components/thinking-panel` | 展开显示 chips、折叠 header 显示「用了 N 个技能」 |

联调真机（Playwright）：
- 触发场景：示例 skill 描述与 user 问题强相关 → 真机抓到 `skill-load` SSE 帧、chip 流式出现 → ✓ → 最终回答含 skill 内容
- 不相关问题 → 不触发 tool call、chip 区为空

## 八、风险与取舍

| 风险 | 应对 |
|---|---|
| DeepSeek 工具流式 delta.tool_calls 累积细节（id 出现时机、arguments JSON 分片） | 严格按 OpenAI 规范累积；单测覆盖跨 chunk |
| Next 生产构建可能不打包 `skills/`（运行时 fs 读） | 用 `process.cwd()` 读项目根目录，开发态稳；后续若部署生产再单独处理 |
| 多轮 tool 拉长首字延迟 | UI 即时显示 loading chip，体感"在做事" |
| 模型可能滥用 tool（不该 load 也 load） | 通过 description 写法降低误触；MAX_TOOL_ROUNDS 兜底 |
| "仅本轮"语义与某些场景下用户期望"记住"冲突 | 本期严格遵循；后续若需变更，改 useAgent 的 history 写入策略即可 |

## 九、变更记录

| 日期 | 阶段 | 总结 |
|---|---|---|
| 2026-05-28 | 设计 | 确认 cc 风格目录注入 + tool 按需加载、仅本轮、可多个、思考面板内 chip；范围 11 文件改动 + 2 新文件目录 |
| 2026-05-28 | 实现 | 完成 6 任务（88 条单测全绿），真机联调（Playwright）正向触发与反向不触发都通过。联调发现并修复：DeepSeek thinking 模式要求 reasoning_content 与 tool_calls 一并回传，否则二轮 400 — 已在 streamDeepSeek 内累积 reasoning_content 并通过 tool_call_complete 透传给 route，写入下一轮 assistant.reasoning_content |
| 2026-05-29 | 文档 | 补充「命中判定与 prompt 注入全过程（逐步）」小节：澄清命中由模型自主决策（后端无关键词匹配）、注入是把 SKILL.md 全文作为 tool 消息追加到对话末尾而非改 system prompt |
| 2026-05-29 | 实现 | 新增 CC 风格 references 按需加载：第二个工具 read_skill_file + readSkillFile() 多重路径沙箱（白名单 / 仅 references\/ / 仅 .md），MAX_TOOL_ROUNDS 4→8，skill 帧加 kind 区分 skill\/reference（reference 不计入「用了 N 个技能」、chip 用 ↳ 虚线边）。新增 12 条单测（共 100 绿）。示例：writer/references/style_examples.md |
| 2026-05-29 | 实现 | skill 内容更新：vh-research 重命名为 research；删除示例 skill project-code-style；新增 writer 写作 skill（含 references content_methodology.md / style_examples.md），references 示例改以 writer 为准 |
| 2026-05-29 | 文档 | 校正与对齐：MAX_TOOL_ROUNDS 现状描述由 4/8 更正为 16（代码已升至 16）；补充第三个工具 web_search —— 联网搜索复用同一 tool 回环（kind:"search"），详见 接入Tavily联网搜索.md |
| 2026-05-29 | 优化 | chip 图标化 + 联网计数收敛：引入 lucide-react，chip 类型/状态标记由 emoji/unicode 改为 Lucide 矢量图标（技能 Sparkles / 联网 Globe / 补充 CornerDownRight；loaded→Check、error→TriangleAlert；loading 仍 animate-pulse 不引旋转防抖动，图标带 data-icon 供测试定位）。计数规则改为「真实技能逐个计 + 联网搜索无论几次合并计 1 + reference 不计入」。仅改 skill-chips/thinking-panel 两组件 + 各自单测，+2 用例（共 114 绿） |
| 2026-05-29 | 调优 | research 的 description 触发词扩展：补「深度分析」「深入分析」两个更轻的触发词。背景：问「深入分析一下 X」时模型只命中 web_search 未命中 research（命中由模型自主判断，原触发词偏「研究报告」一档），扩词后此类轻表述也更易触发 research，提升与联网搜索的共现概率。仅改 skill 描述，不动 route 代码（联网与 skill 本就无互斥，可同轮/跨轮共存）|
