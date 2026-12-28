# Skills 目录

本目录用于存放项目内置的 Skill 文档。`/api/chat` 在每次请求开始时会扫描本目录，把每个合法 skill 的 `name + description` 注入到模型系统提示。当用户问题涉及某个 skill 的领域时，模型会通过 `load_skill` 工具调用主动加载该 skill 的全文到当前对话上下文，再据此回答。

## 目录结构

```
skills/
├── README.md                    ← 本文档，不会被加载
└── <skill-slug>/
    ├── SKILL.md                 ← 必含；被触发时整篇加载到对话
    └── references/              ← 可选；CC 风格补充材料，按需加载
        └── <something>.md       ← 仅 references/ 下的 .md 可被模型读取
```

## references 补充材料（CC 风格按需加载）

把不必每次都进上下文的细则、长表、示例集放到 `references/` 下，按需加载、省 token：

- SKILL.md 是入口，被触发时**整篇**加载。
- 在 SKILL.md 正文里**自行引用**补充文件路径（如「详见 `references/fields.md`」）。模型读到引用、确需细节时才会用 `read_skill_file` 把它单独拉进来。后端不会自动列 references 清单——**要不要被读到，取决于你在 SKILL.md 里有没有写明引用**。
- 安全收紧：只有 `<skill>/references/` 下的 `.md` 可被读取；绝对路径、`..` 越权、非 `.md`、references 之外的文件一律拒绝。
- 仍是「仅本轮生效」：reference 内容不写入历史，下一轮需要时模型重新加载。

## SKILL.md 必含 frontmatter

```markdown
---
name: <kebab-case-slug>
description: 触发条件 + 能力简述，单行，<= 140 字
---

# 标题

skill 正文（markdown）。一般包含：
- 这个 skill 解决什么问题
- 关键概念 / 规则 / 数据结构
- 示例 / 反例 / 边界
```

## 校验规则

- `name`、`description` 必填
- `name` 必须等于目录名（防错配）
- 任一字段缺失或不一致 → 启动扫描时跳过（console.warn 提示），不阻塞

## 加载语义

- **仅本轮生效**：模型在某一轮加载的 skill 内容不会自动延续到下一轮；下一轮再问类似问题时，模型仍需自行决定是否再次加载
- **同一轮可加载多个**：模型可在一次回答前连续发起多个 `load_skill` / `read_skill_file` 调用，加载后再综合作答
- **加载状态可视化**：前端思考面板顶部会展示 chip（⟳ loading → ✓ loaded / ⚠ error）；reference chip 用 `↳` + 虚线边表示从属于某个 skill，且不计入「用了 N 个技能」

## 触发线写法建议（写好 description 的关键）

`description` 是模型决定"是否加载这个 skill"的唯一依据。建议：
- 写清"什么场景下加载"（触发线）+ "加载后能提供什么"（能力线）
- 越具体越不易误触；越抽象越易被随意加载浪费 token
- 例：`description: 项目代码审查规则与常见反模式。当用户要求做代码审查、或评估某段代码是否符合本项目规范时加载。`
