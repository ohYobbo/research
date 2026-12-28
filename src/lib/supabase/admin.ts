import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getServerSupabaseUrl } from "./env";

/**
 * service-role Supabase 客户端：**绕过 RLS**，只用于写全局共享表（当前仅 `hot_snapshots`）。
 *
 * 为什么项目需要它：`hot_snapshots` 是第一张全局共享表，所有登录用户读同一份数据。
 * 写权限若下放给 authenticated，任何登录用户都能往全局表塞任意 payload，而这份数据
 * 会被读进模型上下文——等于给了所有人一个共享的 prompt 注入投放点。所以写入必须由
 * 服务端独占，而 RLS 里「服务端独占」的表达方式就是 service-role。
 *
 * ## 攻击面（如实列账）
 *
 * 这个 key **拥有整库读写、无视一切 RLS**。泄露 = 全部用户数据泄露 + 可篡改。
 * 因此本模块的约束比普通模块严：
 *
 * 1. **绝不进浏览器包**。env 名不带 `NEXT_PUBLIC_` 前缀，Next 不会把它注入客户端；
 *    再加下面的 `typeof window` 运行时断言兜底。本模块只允许被 route handler /
 *    server-only 模块 import——**任何 `"use client"` 文件 import 它都是事故**。
 *    （项目未装 `server-only` 包，做不到构建期报错，靠命名约定 + 运行时断言 + 评审。）
 * 2. **只写、不代读用户数据**。读用户自己的东西一律走 `server.ts` 的 anon+RLS 客户端，
 *    让 RLS 继续生效。用 service-role 去读用户数据 = 主动放弃数据库层的隔离。
 * 3. **不碰 auth**：`persistSession: false` + `autoRefreshToken: false`，
 *    避免它接管任何会话状态（默认行为会尝试持久化，服务端上下文里既无用又危险）。
 * 4. **未配置时返回 null**，调用方降级为只读（读已有快照、不抓新的），而不是崩掉。
 *    本地开发默认就是这个状态。
 */

let cached: SupabaseClient | null = null;

/** 是否配置了 service-role（决定快照能不能写入 / 惰性抓取能不能落库） */
export function isServiceRoleConfigured(): boolean {
  return (
    !!process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() &&
    !!getServerSupabaseUrl()
  );
}

/**
 * 取 service-role 客户端；未配置返回 null（调用方须降级，不得抛给用户）。
 * 在浏览器里调用直接抛——这条断言存在的意义是把「误 import 进客户端」从静默的
 * 密钥泄露变成一眼可见的崩溃。
 */
export function getServiceRoleClient(): SupabaseClient | null {
  if (typeof window !== "undefined") {
    throw new Error("service-role 客户端只能在服务端使用");
  }
  if (cached) return cached;
  const url = getServerSupabaseUrl();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !key) return null;
  cached = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return cached;
}

/** 测试用：清掉 memoized 实例，让下次调用重读 env */
export function resetServiceRoleClientForTest(): void {
  cached = null;
}
