import { NextResponse, type NextRequest } from "next/server";
import { getAdminAuth, SESSION_COOKIE_NAME } from "./admin";

/**
 * 路由守卫（由 src/proxy.ts 调用）：
 * - 校验 HttpOnly Firebase Session Cookie（本地公钥验签，无远程 Auth 往返）
 * - 未登录访问页面 → 307 重定向至 /login；未登录访问 /api/* → 401 JSON
 * - 放行 /login、/share/* 与 /api/auth/session、/api/hot/refresh（后者自有 Bearer 鉴权）
 * - 已登录访问 /login → 307 重定向至 /
 */
export async function updateSession(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  const isLoginPage = pathname === "/login";
  const isPublicShare = pathname.startsWith("/share/");
  const isAuthEndpoint = pathname.startsWith("/api/auth/");
  const isHotRefresh = pathname === "/api/hot/refresh";

  if (isAuthEndpoint || isHotRefresh) {
    return NextResponse.next({ request });
  }

  const sessionCookie = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  let authed = false;

  if (sessionCookie) {
    try {
      await getAdminAuth().verifySessionCookie(sessionCookie, false);
      authed = true;
    } catch {
      authed = false;
    }
  }

  const redirectTo = (path: string, clearInvalidCookie = false) => {
    const url = request.nextUrl.clone();
    url.pathname = path;
    const res = NextResponse.redirect(url);
    if (clearInvalidCookie) {
      res.cookies.delete(SESSION_COOKIE_NAME);
    }
    return res;
  };

  if (!authed && !isLoginPage && !isPublicShare) {
    if (pathname.startsWith("/api/")) {
      const res = NextResponse.json({ error: "未登录" }, { status: 401 });
      if (sessionCookie) res.cookies.delete(SESSION_COOKIE_NAME);
      return res;
    }
    return redirectTo("/login", Boolean(sessionCookie));
  }

  if (authed && isLoginPage) {
    return redirectTo("/");
  }

  const res = NextResponse.next({ request });
  if (!authed && sessionCookie) {
    res.cookies.delete(SESSION_COOKIE_NAME);
  }
  return res;
}
