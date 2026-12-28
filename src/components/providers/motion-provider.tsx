"use client";

import { MotionConfig } from "motion/react";

/**
 * Framer Motion 全局配置：reducedMotion="user" 让所有 motion 组件在系统
 * 「减弱动态效果」开启时自动去掉位移/缩放动画、保留透明度过渡——
 * 即「更柔和而非全无」。一处接入覆盖 toast/弹窗/菜单/登录页全部 FM 动效；
 * CSS 动画（enter-up 系）与命令式 animate()（overscroll 橡皮筋）不在其管辖，
 * 前者已有 @media 降级，后者是手势 1:1 反馈、保留合理。
 */
export function MotionProvider({ children }: { children: React.ReactNode }) {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>;
}
