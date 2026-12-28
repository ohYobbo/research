import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { getServerSupabaseAnonKey, getServerSupabaseUrl } from "./env";

export async function updateSession(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(
    getServerSupabaseUrl(),
    getServerSupabaseAnonKey(),
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          for (const { name, value } of cookiesToSet) {
            request.cookies.set(name, value);
          }
          supabaseResponse = NextResponse.next({ request });
          for (const { name, value, options } of cookiesToSet) {
            supabaseResponse.cookies.set(name, value, options);
          }
        },
      },
    },
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const pathname = request.nextUrl.pathname;
  const isLoginPage = pathname === "/login";
  // 分享页 /share/* 公开可看（含未登录）：单轮快照对 anon 只读，不强制登录。
  // 未登录访问者在分享页里任何"主动调接口"的操作（续问、上传、新聊天）由前端拦截跳登录。
  const isPublicShare = pathname.startsWith("/share/");

  // 重定向响应必须拷贝 supabaseResponse 上可能刚写入的会话 cookie：
  // getUser() 触发 token 轮换时，新 token 只落在 supabaseResponse（经 setAll）上，
  // 裸 NextResponse.redirect 会把它丢掉——浏览器继续持有已被轮换掉的旧 token，
  // 下次请求刷新失败，表现为窄窗口偶发登出。
  const redirectTo = (path: string) => {
    const url = request.nextUrl.clone();
    url.pathname = path;
    const res = NextResponse.redirect(url);
    for (const cookie of supabaseResponse.cookies.getAll()) {
      res.cookies.set(cookie);
    }
    return res;
  };

  if (!user && !isLoginPage && !isPublicShare) {
    // API 请求未登录给 401 JSON：307 跳登录页对 fetch 调用方是一坨不可辨的 HTML，
    // 客户端拿不到明确的「未登录」信号（各 API 路由自身的 401 校验仍在，双保险）
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ error: "未登录" }, { status: 401 });
    }
    return redirectTo("/login");
  }

  if (user && isLoginPage) {
    return redirectTo("/");
  }

  return supabaseResponse;
}
