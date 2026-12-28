"use client";

import { useCallback, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { PanelLeft } from "lucide-react";
import { LogoutButton } from "@/components/auth/logout-button";
import { LoginButton } from "@/components/auth/login-button";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { Tooltip } from "@/components/ui/tooltip";
import { DocumentsPanel } from "@/components/documents/documents-panel";
import { HotListPanel } from "@/components/hot/hot-list-panel";
import { AiHotPanel } from "@/components/aihot/ai-hot-panel";
import { ComposerInboxProvider } from "./composer-inbox-context";
import { ConversationList } from "./conversation-list";
import { Sidebar } from "./sidebar";
import { TopBar } from "./top-bar";
import { ShareButton } from "./share-button";
import { ExportButton } from "./export-button";
import { HistoryProvider, useHistory } from "./history-context";
import {
  ConversationMetaProvider,
  useConversationMeta,
} from "./conversation-meta-context";
import {
  ActiveConversationProvider,
  useActiveConversation,
} from "./active-conversation-context";

export interface MainShellProps {
  /** 服务端按 cookie 注入的初始收起态，避免刷新闪烁（见 (main)/layout.tsx） */
  initialCollapsed?: boolean;
  /**
   * 访问者是否已登录。未登录只会出现在公开分享页 /share/*：渲染受限外壳——
   * 侧栏无历史、顶栏只留「模式选择 + 登录」，新聊天等需要登录的操作引导去登录。
   */
  authed?: boolean;
  /** 主聊天区（page 子树） */
  children: ReactNode;
}

// 路径解析收敛到 conversation-path.ts（与 ActiveConversationProvider 共用同一实现），
// 此处 re-export 保持既有导入路径不变。
import { activeIdFromPath } from "./conversation-path";
export { activeIdFromPath };

/**
 * 持久化外壳：侧边栏（含历史列表，可收起）+ 顶栏，跨 / 与 /c/[id] 不重挂。
 * 当前高亮会话由 usePathname 推导；应用内切换走 pushState 同壳换视图
 * （见 ActiveConversationProvider），切换动作纯客户端、零服务端往返、不受冷启动影响。
 */
export function MainShell({
  initialCollapsed = false,
  authed = true,
  children,
}: MainShellProps) {
  return (
    <HistoryProvider>
      <ConversationMetaProvider>
        <ActiveConversationProvider>
          {/* 侧栏热榜抽屉 → 聊天输入框的投递通道；两者在树上没有共同状态持有者 */}
          <ComposerInboxProvider>
            <MainShellInner initialCollapsed={initialCollapsed} authed={authed}>
              {children}
            </MainShellInner>
          </ComposerInboxProvider>
        </ActiveConversationProvider>
      </ConversationMetaProvider>
    </HistoryProvider>
  );
}

function MainShellInner({
  initialCollapsed,
  authed,
  children,
}: {
  initialCollapsed: boolean;
  authed: boolean;
  children: ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const { version } = useHistory();
  const { meta } = useConversationMeta();
  const { newConversation } = useActiveConversation();
  const [collapsed, setCollapsed] = useState(initialCollapsed);
  // 移动端抽屉展开态：临时态，不持久化——每次进入从关闭开始（同 ChatGPT）。
  const [mobileOpen, setMobileOpen] = useState(false);
  const activeId = activeIdFromPath(pathname);

  const closeMobile = useCallback(() => setMobileOpen(false), []);
  const openMobile = useCallback(() => setMobileOpen(true), []);

  // 已登录：新聊天走同壳即时重置（newConversation，纯客户端零往返，避免刷新后首点的动态 layout 往返顿挫）；
  // 未登录：任何新会话动作都引导登录。移动端顺带关抽屉。
  const handleNewChat = useCallback(() => {
    closeMobile();
    if (authed) {
      newConversation();
    } else {
      router.push("/login");
    }
  }, [authed, newConversation, router, closeMobile]);
  // 删除会话：若删的正是当前打开的会话，导航回新会话空态
  const handleDeleted = useCallback(
    (id: string) => {
      if (id === activeId) router.push("/");
    },
    [activeId, router],
  );

  // 桌面端收起态写 cookie 持久化（服务端 layout 读取注入 initialCollapsed，刷新不闪烁）
  const toggleCollapsed = useCallback(() => {
    setCollapsed((c) => {
      const next = !c;
      document.cookie = `sidebar-collapsed=${next ? "1" : "0"}; path=/; max-age=31536000; samesite=lax`;
      return next;
    });
  }, []);

  // 侧栏内「收起」按钮：移动端（<md）关抽屉、桌面端收起。断点仅在点击时读取，无水合问题。
  const toggleSidebar = useCallback(() => {
    if (
      typeof window !== "undefined" &&
      window.matchMedia("(max-width: 767px)").matches
    ) {
      closeMobile();
    } else {
      toggleCollapsed();
    }
  }, [closeMobile, toggleCollapsed]);

  return (
    <div className="flex h-screen w-full overflow-hidden">
      {/* 移动端抽屉遮罩：展开时盖住内容、点击关抽屉；桌面端不显示（md:hidden） */}
      <div
        aria-hidden="true"
        onClick={closeMobile}
        className={`fixed inset-0 z-40 bg-black/40 transition-opacity duration-300 md:hidden ${
          mobileOpen ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
      />
      <Sidebar
        onNewChat={handleNewChat}
        collapsed={collapsed}
        mobileOpen={mobileOpen}
        onToggleCollapse={toggleSidebar}
        // 未登录访问者（公开分享页）不给热榜 / AI热点入口：两个接口都要求登录，
        // 给了只会拿到 401
        navExtra={
          authed ? (
            <>
              <HotListPanel />
              <AiHotPanel />
            </>
          ) : null
        }
      >
        {/* 未登录访问者：无历史会话区（不拉取、不渲染列表） */}
        {authed ? (
          <ConversationList
            activeId={activeId}
            refreshKey={version}
            onDeleted={handleDeleted}
            onNavigate={closeMobile}
          />
        ) : null}
      </Sidebar>
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar
          left={
            <>
              {/* 移动端：始终显示，打开抽屉（桌面端隐藏） */}
              <button
                type="button"
                onClick={openMobile}
                aria-label="打开菜单"
                className="pressable hit-44 relative flex size-8 items-center justify-center rounded-lg text-steel transition-colors hover:bg-hairline hover:text-ink md:hidden"
              >
                <PanelLeft size={18} />
              </button>
              {/* 桌面端：仅收起时显示，展开侧边栏（移动端隐藏） */}
              {collapsed ? (
                <Tooltip label="展开侧边栏">
                  <button
                    type="button"
                    onClick={toggleCollapsed}
                    aria-label="展开侧边栏"
                    className="pressable hit-44 relative hidden size-8 items-center justify-center rounded-lg text-steel transition-colors hover:bg-hairline hover:text-ink md:flex"
                  >
                    <PanelLeft size={18} />
                  </button>
                </Tooltip>
              ) : null}
            </>
          }
          right={
            authed ? (
              <>
                {meta && <ExportButton key={`export-${meta.id}`} turn={meta.turn} />}
                {meta && <ShareButton key={meta.id} turn={meta.turn} />}
                <DocumentsPanel />
                <ThemeToggle />
                <LogoutButton />
              </>
            ) : (
              // 未登录访问者：只保留模式选择（主题）与登录
              <>
                <ThemeToggle />
                <LoginButton />
              </>
            )
          }
        />
        {children}
      </div>
    </div>
  );
}
