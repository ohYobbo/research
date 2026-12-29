import { cookies } from "next/headers";
import {
  getAdminAuth,
  SESSION_COOKIE_NAME,
  SESSION_MAX_AGE_MS,
  SESSION_MAX_AGE_SECONDS,
} from "@/lib/firebase/admin";

export const dynamic = "force-dynamic";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

/**
 * POST /api/auth/session
 * 接收前端 Firebase Auth 登录拿到的 ID Token，验签后签发 HttpOnly Session Cookie。
 */
export async function POST(req: Request) {
  let body: { idToken?: unknown } | null = null;
  try {
    body = (await req.json()) as { idToken?: unknown };
  } catch {
    return json({ error: "请求体不是合法 JSON" }, 400);
  }

  const idToken = typeof body?.idToken === "string" ? body.idToken.trim() : "";
  if (!idToken) {
    return json({ error: "缺少 idToken" }, 400);
  }

  try {
    const auth = getAdminAuth();
    const decoded = await auth.verifyIdToken(idToken);
    // 仅允许刚登录不久（5 分钟内）的 ID Token 换取长效 Session Cookie
    const authTimeSec = typeof decoded.auth_time === "number" ? decoded.auth_time : 0;
    const nowSec = Math.floor(Date.now() / 1000);
    if (authTimeSec > 0 && nowSec - authTimeSec > 5 * 60) {
      return json({ error: "登录凭证已过期，请重新登录" }, 401);
    }

    const sessionCookie = await auth.createSessionCookie(idToken, {
      expiresIn: SESSION_MAX_AGE_MS,
    });

    const cookieStore = await cookies();
    cookieStore.set(SESSION_COOKIE_NAME, sessionCookie, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: SESSION_MAX_AGE_SECONDS,
    });

    return json({
      ok: true,
      user: {
        id: decoded.uid,
        email: decoded.email ?? null,
      },
    });
  } catch (e) {
    console.error("创建登录会话失败", e);
    return json({ error: "登录凭证无效或已过期，请重试" }, 401);
  }
}

/**
 * DELETE /api/auth/session
 * 退出登录：清除服务端 HttpOnly Session Cookie。
 */
export async function DELETE() {
  const cookieStore = await cookies();
  cookieStore.delete(SESSION_COOKIE_NAME);
  return json({ ok: true });
}
