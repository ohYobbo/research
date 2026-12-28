/**
 * Supabase 公开配置读取（URL + anon key）。
 *
 * 兼容两种注入方式：
 * 1. 构建期注入（.env.local / Vercel / docker --build-arg）：Next.js 内联 process.env.NEXT_PUBLIC_*
 * 2. 纯运行时注入（Google Cloud Run GitHub 持续部署等不在 docker build 传 build-arg 的场景）：
 *    服务端通过动态索引读取 process.env（避免打包器在构建期将其折叠为 undefined），
 *    并由 RootLayout 注入 window.__SUPABASE_ENV__ 供浏览器客户端读取。
 *
 * 注意：仅限 URL 与 anon public key（Supabase 公开客户端凭据，依赖 RLS 保护数据）；
 * 严禁将任何服务端密钥（如 SUPABASE_SERVICE_ROLE_KEY）放进此对象。
 */

export interface SupabasePublicEnv {
  url: string;
  anonKey: string;
}

declare global {
  interface Window {
    __SUPABASE_ENV__?: Partial<SupabasePublicEnv>;
  }
}

function readServerRuntimeEnv(name: string): string {
  const env: Record<string, string | undefined> = process.env;
  return env[name]?.trim() ?? "";
}

/** 服务端读取 Supabase URL（动态读运行时 env，构建期未传也能在容器启动时生效） */
export function getServerSupabaseUrl(): string {
  return readServerRuntimeEnv("NEXT_PUBLIC_SUPABASE_URL");
}

/** 服务端读取 Supabase anon key */
export function getServerSupabaseAnonKey(): string {
  return readServerRuntimeEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY");
}

/** 服务端取成对公开配置（供 RootLayout 注入浏览器运行时兜底） */
export function getServerSupabasePublicEnv(): SupabasePublicEnv {
  return {
    url: getServerSupabaseUrl(),
    anonKey: getServerSupabaseAnonKey(),
  };
}

/** 浏览器端读取 Supabase 公开配置：优先构建期内联值，缺省回退 RootLayout 运行时注入 */
export function getBrowserSupabasePublicEnv(): SupabasePublicEnv {
  const buildUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ?? "";
  const buildAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ?? "";
  const runtime =
    typeof window !== "undefined" ? window.__SUPABASE_ENV__ : undefined;

  return {
    url: buildUrl || runtime?.url?.trim() || "",
    anonKey: buildAnonKey || runtime?.anonKey?.trim() || "",
  };
}
