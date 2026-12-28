import { NextResponse } from "next/server";

// 服务端运行的 API 路由示例（Route Handler）。
// force-dynamic：每次请求实时执行，也顺带证明本项目是服务端模式而非静态导出。
export const dynamic = "force-dynamic";

export function GET() {
  return NextResponse.json({
    status: "ok",
    timestamp: new Date().toISOString(),
  });
}
