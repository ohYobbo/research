"use client";

import type { CSSProperties } from "react";
import "./ShinyText.css";

export interface ShinyTextProps {
  text: string;
  /** 关闭扫光，回落为纯基色静态文字 */
  disabled?: boolean;
  /** 一次扫光时长（秒），默认 4s */
  speed?: number;
  /** 基字色（任意 CSS 颜色值），默认 ink */
  baseColor?: string;
  /** 高光带色（任意 CSS 颜色值），默认浅金属灰 */
  sheenColor?: string;
  className?: string;
}

/**
 * 扫光文字：一道金属高光带横扫文字（react-bits ShinyText 的浅底重调版）。
 * 基字色 / 高光色可通过 baseColor / sheenColor 注入，适配不同层（提问气泡用
 * ink、思考标签用 steel）。详见同目录 ShinyText.css 的设计说明。
 */
export default function ShinyText({
  text,
  disabled = false,
  speed = 4,
  baseColor,
  sheenColor,
  className = "",
}: ShinyTextProps) {
  const style = {
    animationDuration: `${speed}s`,
    ...(baseColor ? { "--shiny-base": baseColor } : null),
    ...(sheenColor ? { "--shiny-sheen": sheenColor } : null),
  } as CSSProperties;
  return (
    <span
      className={`shiny-text${disabled ? " shiny-text--off" : ""}${
        className ? ` ${className}` : ""
      }`}
      style={style}
    >
      {text}
    </span>
  );
}
