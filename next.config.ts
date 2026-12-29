import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // 前后端一体：使用 standalone 产出精简 Node 服务产物，适配 Docker / Cloud Run 部署。
  // 不要启用 output:'export'（静态导出会禁用 API 路由）。
  output: "standalone",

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
  // firebase-admin / @google-cloud/* 含 gRPC/proto 与原生服务端凭证依赖，显式外部化。
  serverExternalPackages: [
    "fontkit",
    "@firecrawl/anydoc",
    "firebase-admin",
    "@google-cloud/firestore",
    "@google-cloud/storage",
  ],

  // 运行时通过 fs 读取的资源文件（PDF 中文子集字体 + /api/chat 动态扫描的 skills/），
  // 以及 Node 22 require(esm) 命中 lru-cache v11 "module-sync" 条件导出的 dist/esm 文件
  // （standalone 的 @vercel/nft 仅追踪 CJS 入口，漏拷 dist/esm/node/index.min.js）。
  outputFileTracingIncludes: {
    "/*": [
      "./node_modules/lru-memoizer/node_modules/lru-cache/dist/**",
      "./node_modules/jwks-rsa/node_modules/lru-cache/dist/**",
      "./node_modules/@google-cloud/firestore-api/build/protos/**",
      "./node_modules/google-gax/build/protos/**",
    ],
    "/api/export/pdf": ["./src/lib/export/assets/fonts/**"],
    "/api/chat": ["./skills/**"],
  },
};

export default nextConfig;
