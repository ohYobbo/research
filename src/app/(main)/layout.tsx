import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { MainShell } from "@/components/layout/main-shell";

/**
 * 主区布局：侧边栏 + 顶栏的持久壳，跨 / 与 /c/[id] 不重挂（切会话不闪）。
 * 服务端读取收起态 cookie 注入初始值，避免客户端再切换造成的刷新闪烁。
 * 同时判定访问者是否登录：未登录只会落到公开分享页 /share/*，渲染受限外壳（无历史、顶栏只留模式选择+登录）。
 */
export default async function MainLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const collapsed = (await cookies()).get("sidebar-collapsed")?.value === "1";
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return (
    <MainShell initialCollapsed={collapsed} authed={!!user}>
      {children}
    </MainShell>
  );
}
