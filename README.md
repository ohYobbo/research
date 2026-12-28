This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to load **DM Sans** (per the in-repo `minimax-design-system` skill); Chinese text falls back to the system sans-serif.

## 部署说明

**本项目是前后端一体的 Next.js 应用**（App Router）：页面与后端 API 路由（`app/api/*`）同仓部署。因此**必须以 Node 服务运行**，不能用静态导出（`output: 'export'`）或纯静态托管——那会禁用 API 路由。

### 环境变量与数据库迁移

1. 复制 `.env.example` 为 `.env.local`（或生产环境 `.env.production`），按需配置各项环境变量（`NEXT_PUBLIC_SUPABASE_*` 为构建期与运行时变量，服务端密钥如 `DEEPSEEK_API_KEY`、`TAVILY_API_KEY`、`EMBEDDING_API_KEY`、`SUPABASE_SERVICE_ROLE_KEY` 仅在服务端注入，切勿暴露至浏览器端）。
2. 在 Supabase SQL Editor 中按文件名日期顺序执行 `supabase/migrations/*.sql`。
3. **热榜快照（可选）**：
   - 应用 `supabase/migrations/20260727_hot_snapshots.sql`（建 `hot_snapshots` 表与只读 RPC，详见 `supabase/README.md`）。
   - 服务端注入 `SUPABASE_SERVICE_ROLE_KEY`（不配置时降级为只读已有快照、不自动更新）。
   - **定时兜底（可选）**：配置 `HOT_REFRESH_TOKEN` 后，可通过任意 cron 每日调用刷新端点（未配置时该端点返回 404）：

```bash
curl -fsS -X POST https://<host>/api/hot/refresh \
  -H "Authorization: Bearer $HOT_REFRESH_TOKEN"
```

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
