# datahub-research-fe 项目指南

AI 研究助手（datahub/research），**Next.js 全栈项目**：页面与后端 API 路由同仓，必须以 Node 服务运行（`next.config.ts` 明确禁止静态导出）。分支模型、plan/hotfix 流程见上层 `../CLAUDE.md`；本项目版本号从 v1 起（当前 v2）。

## 技术栈与环境

- Next.js **16**（App Router，`src/app/`）+ React 19 + TypeScript strict；路径别名 `@/*` → `src/*`
- Tailwind CSS **v4**（走 PostCSS，无 tailwind.config）；UI 遵循项目级 skill **minimax-design-system**（黑白单色 + DM Sans），做任何 UI 前先看它——唯强调色已从珊瑚橙换成 Supabase 绿双档 `brand`/`brand-text`（底色/文字分档，`coral` token 已删；见 `doc/plans/v2/supabase色彩主题.md`），色值全 hex 不用 oklch（旧 iOS WebView 兼容）
- Supabase：认证 + Postgres(pgvector) + Storage；大模型走 DeepSeek（openai SDK 封装于 `src/lib/ai/deepseek.ts`）；联网搜索 Tavily；嵌入 SiliconFlow bge-m3
- 包管理器 **npm**；Node 对齐 22（README 构建镜像 node:22.18.0）

## 命令

- `npm run dev` / `build` / `start` / `lint`
- `npm test`（vitest run，测试文件与源码同目录并置）/ `npm run test:watch`
- `RAG_EVAL_LABEL=<label> npm run eval:rag`：RAG 检索评测（真实嵌入，需 `EMBEDDING_API_KEY`；
  语料/查询/历史分数在 `eval/rag/`，嵌入按内容缓存重复跑零费用；体系说明见 `doc/plans/v2/rag准确率优化.md`）
- 闪测已治理（2026-07-03，`doc/plans/v2/闪测治理.md`）：流式链路计时断言 waitFor 放宽到 5s；全量红了仍先单跑失败文件再下结论
- **CI/CD 配置只在 `test` 分支上**——`main` 和各 `feature/v2/*` 分支都没有 `.gitlab-ci.yml`，
  在功能分支上找不到它**不代表本项目无 CI**。要看流水线定义走 `git show origin/test:.gitlab-ci.yml`。
  push 到 `test` 即自动构建 + 自动部署（详见 README「持续集成与部署」）

## 关键架构事实（不看代码不会知道）

- **路由守卫入口是 `src/proxy.ts`**（Next 16 用 proxy 取代 middleware 文件约定）；`src/lib/supabase/middleware.ts` 只是被它调用的 session 刷新实现
- **认证是 Supabase Auth**。`doc/plans/v1/登录流程说明.md` 通篇写的 NextAuth/Auth.js 与当前代码完全不符，**不要信那份文档**
- `skills/` 目录是**运行时** AI skill 库（`/api/chat` 每轮扫描注入模型），不是开发工具；skill 的 `name` 必须等于目录名
- `src/lib/history/`、`documents/` 存在 client 与 `.server` 双份实现，修改数据访问层要两份同步（错误语义不一致是已知 P2 待办）
- `next/image` 优化被显式关闭（`images.unoptimized: true`，standalone 机上 sharp 会 502），勿贸然打开
- 文档解析引擎是 `@firecrawl/anydoc`（napi 原生模块）：必须保持在 `serverExternalPackages`，
  standalone 部署靠 outputFileTracing 拷带平台二进制包——从配置里移除它会复刻 sharp 类线上故障

## Supabase / 环境变量

- **无本地 Supabase 实例**，开发直连远端项目；`supabase/migrations/*.sql` 是手动应用的版本化记录——新环境须按文件名日期顺序逐个在 SQL Editor 执行，README 即部署手册
- Storage 路径约定 `{user_id}/{document_id}.{ext}`，首层文件夹即 user_id，破坏此约定 RLS 隔离失效
- env 模板见 `.env.example`（唯一入库的 env 文件）；本地 `.env.local` 当前只配了 Supabase + DeepSeek + Tavily 四个 key
- **RAG 是可选特性**：不配 `EMBEDDING_API_KEY` 则 knowledge_search 工具不注册（本地当前即此状态）；`EMBEDDING_DIM` 必须与 migration 的 `vector(1024)` 一致，换嵌入模型要同步改 SQL 和 env

## 流程与文档

- commit 风格：`feat - 中文描述` / `fix - ...` / `perf - ...`；合并用 `--no-ff`
- loop engineering（issue→MR 半自动闭环）：公共规约在 `../loop/README.md`（豁免对账见 `../CLAUDE.md`），本项目参数在 `doc/loop-engineering/README.md`
- plan 文档在 `doc/plans/v{N}/`；`doc/待办事项.md` 是全项目架构审查遗留清单（P0/P1/P2 已全清，余一项待人工在 Supabase 控制台核对 RLS），动手前值得先看
- `docs/superpowers/plans/` 只有 1 个历史遗留文件，**本项目 plan 一律写 `doc/plans/`**，不要再往 superpowers 目录写
