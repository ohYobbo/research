import { Loader2 } from "lucide-react";

export interface SpinnerProps {
  /** 图标尺寸（px），默认 16 */
  size?: number;
  /**
   * 可选可见文案（如「上传中…」「登录中」），显示在图标右侧。
   * 不传则渲染 sr-only「加载中」，纯图标动效也对读屏可读。
   */
  label?: string;
  /** 覆盖外观（默认 text-steel 单色）；深色底按钮上可传别的前景色。 */
  className?: string;
}

/**
 * 全站统一的加载动效：单色、扁平，沿用输入框附件已有的 Loader2 + animate-spin 约定，
 * 契合设计系统的黑白单色。用于非流式的加载占位 / 按钮动作态；不进入流式高频重渲区
 * （旋转 transform 在那里会亚像素抖动，见 skill-chips 的说明）。
 */
export function Spinner({ size = 16, label, className = "text-steel" }: SpinnerProps) {
  return (
    <span role="status" className={`inline-flex items-center gap-2 ${className}`}>
      <Loader2 size={size} className="shrink-0 animate-spin" aria-hidden="true" />
      {label ? (
        <span className="text-sm">{label}</span>
      ) : (
        <span className="sr-only">加载中</span>
      )}
    </span>
  );
}
