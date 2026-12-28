export interface TopBarProps {
  /** 顶栏左侧（如侧边栏展开按钮） */
  left?: React.ReactNode;
  /** 顶栏右侧操作区（如主题切换、退出登录） */
  right?: React.ReactNode;
}

/**
 * 顶部导航栏：左右两侧承载操作按钮。纯展示组件。
 */
export function TopBar({ left, right }: TopBarProps) {
  return (
    <header className="flex h-14 shrink-0 items-center justify-between border-b border-hairline bg-canvas px-5">
      <div className="flex items-center gap-2">{left}</div>
      <div className="flex items-center gap-2">{right}</div>
    </header>
  );
}
