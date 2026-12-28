import Image from "next/image";
import { PanelLeftClose, SquarePen } from "lucide-react";
import { Tooltip } from "@/components/ui/tooltip";
import logo from "@/assets/logo.png";

export interface SidebarProps {
  /** 点击"新聊天"时触发，由上层负责重置会话 */
  onNewChat: () => void;
  /** 桌面端是否收起（宽度归零，参与 flex 布局） */
  collapsed?: boolean;
  /** 移动端抽屉是否展开（浮层，脱离文档流，不影响内容宽度） */
  mobileOpen?: boolean;
  /** 点击收起按钮：桌面端收起、移动端关抽屉（由上层按断点决定） */
  onToggleCollapse?: () => void;
  /** 「新聊天」下方的附加入口（当前是热榜抽屉），与新聊天同一视觉层级 */
  navExtra?: React.ReactNode;
  /** 历史记录区：由上层注入（ConversationList） */
  children?: React.ReactNode;
}

/**
 * 左侧边栏：品牌区（logo + 名称 + 收起按钮）/ 新聊天 / 历史会话列表（由上层注入）。纯展示组件。
 * 两种形态按断点切换：
 *  - 桌面端（md+）：inline，随 collapsed 在 w-0 ↔ w-64 间动画伸缩，参与 flex 布局（push）。
 *    内层固定 w-64 并裁剪，避免收起过程中内容被挤压。
 *  - 移动端（<md）：fixed 浮层抽屉，随 mobileOpen 左右滑入/滑出，脱离文档流故不改变内容宽度（overlay）。
 */
export function Sidebar({
  onNewChat,
  collapsed = false,
  mobileOpen = false,
  onToggleCollapse,
  navExtra,
  children,
}: SidebarProps) {
  return (
    <aside
      className={`h-full bg-surface max-md:fixed max-md:inset-y-0 max-md:left-0 max-md:z-50 max-md:w-64 max-md:border-r max-md:border-hairline max-md:transition-transform max-md:duration-300 max-md:ease-drawer md:shrink-0 md:overflow-hidden md:transition-[width] md:duration-200 md:ease-out-strong ${
        mobileOpen ? "max-md:translate-x-0" : "max-md:-translate-x-full"
      } ${collapsed ? "md:w-0" : "md:w-64 md:border-r md:border-hairline"}`}
    >
      <div className="flex h-full w-64 flex-col" aria-hidden={collapsed}>
        {/* 品牌区 */}
        <div className="flex items-center justify-between gap-2.5 px-4 py-4">
          <div className="flex min-w-0 items-center gap-2.5">
            {/* 品牌 logo：纯黑线描透明底，深色模式下由 .dark .brand-logo 反相为白线描（见 globals.css） */}
            <Image
              src={logo}
              alt="AiHead"
              width={32}
              height={32}
              className="brand-logo size-8 shrink-0 object-contain"
            />
            <span className="truncate text-base font-semibold text-ink">
              AiHead
            </span>
          </div>
          <Tooltip label="收起侧边栏">
            <button
              type="button"
              onClick={onToggleCollapse}
              aria-label="收起侧边栏"
              className="pressable hit-44 relative flex size-8 shrink-0 items-center justify-center rounded-lg text-steel transition-colors hover:bg-hairline hover:text-ink"
            >
              <PanelLeftClose size={18} />
            </button>
          </Tooltip>
        </div>

        {/* 新聊天 + 其下方的附加入口（热榜） */}
        <div className="px-3">
          <button
            type="button"
            onClick={onNewChat}
            className="pressable flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium text-ink transition-colors hover:bg-hairline active:bg-hairline"
          >
            <SquarePen size={16} />
            新聊天
          </button>
          {navExtra}
        </div>

        {/* 历史记录区：由上层注入 ConversationList */}
        {children}
      </div>
    </aside>
  );
}
