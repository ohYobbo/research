import Link from "next/link";

/**
 * 全局兜底 not-found：用于真正的未知路由（如手输 /xxx），用主题色铺满整屏，
 * 替代 Next 默认那张脱离主题的黑屏 404。会话查不到不再走这里——改为跳 /login
 * （见 (main)/c/[id] 与 (main)/share/[id]）。
 */
export default function NotFound() {
  return (
    <main className="flex min-h-screen w-full flex-col items-center justify-center gap-4 bg-canvas px-6 text-center">
      <p className="text-5xl font-semibold text-ink">404</p>
      <h1 className="text-lg font-medium text-ink">页面不存在</h1>
      <p className="max-w-md text-sm text-steel">
        你访问的地址可能已失效，或从未存在。
      </p>
      <Link
        href="/"
        className="rounded-full border border-hairline bg-canvas px-4 py-2 text-sm text-steel transition-colors hover:border-ink hover:text-ink"
      >
        返回首页
      </Link>
    </main>
  );
}
