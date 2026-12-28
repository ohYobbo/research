"use client";

import { useRouter } from "next/navigation";

/**
 * 未登录访问者（仅出现在公开分享页的受限顶栏）的登录入口：跳 /login。
 * 填充态 CTA，与退出登录的描边态区分，引导未登录用户登录后继续对话。
 */
export function LoginButton() {
  const router = useRouter();
  return (
    <button
      type="button"
      onClick={() => router.push("/login")}
      className="rounded-full border border-ink bg-ink px-4 py-1.5 text-sm font-semibold text-canvas transition-opacity hover:opacity-90"
    >
      登录
    </button>
  );
}
