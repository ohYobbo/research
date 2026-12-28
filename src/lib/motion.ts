/**
 * 动效 token（Framer Motion 侧）。
 * 与 globals.css @theme 的 --ease-* 保持同值——CSS 变量无法直接喂给 motion 的
 * transition 配置，故两处各存一份，改其一必同步（对照表关系在两处注释互指）。
 * 值取自 emil-skills STANDARDS.md，不自创曲线。
 */

/** 强 ease-out：UI 进出场统一曲线（对应 CSS --ease-out-strong）。 */
export const EASE_OUT_STRONG: [number, number, number, number] = [0.23, 1, 0.32, 1];

/** iOS 抽屉曲线（Ionic，对应 CSS --ease-drawer）：整宽推进/推出这类大位移专用。 */
export const EASE_DRAWER: [number, number, number, number] = [0.32, 0.72, 0, 1];

/** 浮层时长（秒）。出场快于入场：出场是系统响应，应当利落。 */
export const DUR = {
  /** 遮罩淡入 */
  backdrop: 0.15,
  /** 弹窗/面板卡片入场 */
  overlayIn: 0.16,
  /** 所有浮层出场（含遮罩） */
  overlayOut: 0.1,
  /** 轻量菜单/小浮层入场 */
  menu: 0.15,
  /**
   * 侧抽屉入场。单列一档而不是复用 overlayIn：弹窗是「就地出现」，位移只有几像素，
   * 160ms 正合适；侧抽屉要横穿自身整宽（当前 630px），同样的 160ms 会变成瞬移——
   * 看不到轨迹，也就没有「从屏幕外推进来」的物理感。
   */
  drawerIn: 0.28,
  /** 侧抽屉出场。仍快于入场（出场是系统响应），但不至于像 100ms 那样直接消失。 */
  drawerOut: 0.2,
} as const;
