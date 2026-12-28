import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // 前后端一体：保持服务端构建模式（next build 产出 .next/），
  // 以便后续在 app/api 写 API 路由。不要启用 output:'export'（静态导出会禁用 API 路由）。

  // 关闭 Next 内置图片优化：standalone 部署机上的 /_next/image 优化端点（sharp/libvips）
  // 在该机器上不稳定，会 502，并连带把 server.js 拖崩（并发的静态 chunk 被截断、favicon 502）。
  // 本站只展示极小的品牌图（logo 23KB + slogan 2-3KB），优化无收益。关掉后 next/image 直接
  // 引用原始静态文件（/_next/static/media/*，已验证 200），绕开该端点，从根上消除这类 502。
  images: {
    unoptimized: true,
  },

  // fontkit 是纯 Node 包（用 fs 读字体、区分 node/browser 导出条件）。PDF 导出直接 import 它
  // 读子集字体 cmap（见 src/lib/export/pdf/fonts.ts 的 sanitizeForFont）。标记为外部化，
  // 强制服务端按 node 条件解析（保证拿到含 openSync 的 node 构建，而非无 openSync 的 browser 构建）。
  // @firecrawl/anydoc 是 napi 原生模块（文档抽取引擎，加载平台专属 .node 预编译产物），
  // 必须外部化：打包器无法内联 .node 二进制，standalone 由 outputFileTracing 拷带其运行时依赖。
  serverExternalPackages: ["fontkit", "@firecrawl/anydoc"],

  // PDF 导出（@react-pdf/renderer）运行时用 fs 读取中文子集字体（src/lib/export/assets/fonts/*.ttf）。
  // standalone 打包的 outputFileTracing 只追踪 import 依赖，追不到 fs 读的资源文件，需显式纳入，
  // 否则线上 /api/export/pdf 会因读不到字体报错。
  outputFileTracingIncludes: {
    "/api/export/pdf": ["./src/lib/export/assets/fonts/**"],
  },
};

export default nextConfig;
