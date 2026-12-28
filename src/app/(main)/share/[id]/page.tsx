import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { ChatView } from "@/components/layout/chat-view";
import { createClient } from "@/lib/supabase/server";
import { getSharedTurn } from "@/lib/history/shares.server";
import {
  SHARE_META_TITLE,
  shareMetaDescription,
} from "@/lib/history/share-meta";

/**
 * og:image 必须是绝对 URL（微信爬虫不认相对路径）。优先 SITE_URL 显式覆盖；
 * 未配置时从请求头推导——部署侧 nginx 已透传 Host/X-Forwarded-Proto，爬虫按
 * 对外域名访问，推导结果即正确域名，因此通常无需配置。兜底 localhost（仅裸
 * node 本地直跑会走到）。
 */
async function ogImageUrl(): Promise<string> {
  let base = process.env.SITE_URL;
  if (!base) {
    const h = await headers();
    const host = h.get("x-forwarded-host") ?? h.get("host");
    const proto = h.get("x-forwarded-proto") ?? "http";
    base = host ? `${proto}://${host}` : "http://localhost:3000";
  }
  return new URL("/og-share.png", base).toString();
}

/**
 * 分享链接的社交卡片（微信等）meta。微信爬虫只抓初始 HTML：<title> 供旧版、
 * og:* 供新版。getSharedTurn 带 React cache()，与页面渲染共享一次查询；查不到
 * 返回空对象沿用根 metadata，页面本身走 404。
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const snapshot = await getSharedTurn(id);
  if (!snapshot) return {};
  const title = SHARE_META_TITLE;
  const description = shareMetaDescription(snapshot.messages);
  return {
    title,
    description,
    openGraph: {
      title,
      description,
      images: [await ogImageUrl()],
      type: "article",
    },
  };
}

/**
 * 分享视图：公开可看（含未登录，middleware 已放行 /share/*）。按 id 读「单轮快照」渲染那一轮问答。
 * 查不到 → 404。续聊归属由登录态决定：
 * - 已登录访问者：续问即 fork 成自己的会话（insert 新会话，URL 升级 /c/{id}）。
 * - 未登录访问者（anon）：续问 / 上传 / 新聊天等主动调接口的操作由前端拦截跳登录。
 * 受限外壳（未登录时无历史、顶栏只留模式选择+登录）由 (main)/layout.tsx 按登录态决定。
 */
export default async function SharePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const supabase = await createClient();
  const [snapshot, { data: userData }] = await Promise.all([
    getSharedTurn(id),
    supabase.auth.getUser(),
  ]);
  if (!snapshot) notFound();
  return (
    <ChatView
      initialSeed={{ id: snapshot.id, messages: snapshot.messages }}
      fork
      anon={!userData.user}
    />
  );
}
