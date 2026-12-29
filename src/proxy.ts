import { updateSession } from "@/lib/firebase/middleware";
import type { NextRequest } from "next/server";

export async function proxy(request: NextRequest) {
  return updateSession(request);
}

export const config = {
  // og-share.png 是分享卡片图：微信等爬虫匿名拉取，进守卫会被 307 到 /login（拿不到图）
  matcher: ["/((?!api/health|_next/static|_next/image|favicon.ico|og-share.png).*)"],
};
