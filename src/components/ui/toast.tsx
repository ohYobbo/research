"use client";

import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { AlertCircle } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { DUR, EASE_OUT_STRONG } from "@/lib/motion";

export interface ToastProps {
  open: boolean;
  message: string;
  /** 自动消失毫秒数，默认 3000 */
  duration?: number;
  onClose: () => void;
}

/**
 * 轻量提示条（项目无现成 toast，自建，风格对齐 confirm-dialog）：
 * Portal 到 body、底部居中胶囊、motion 上浮淡入、到时自动消失。
 * 用项目 token，贴合极简风；危险/错误用 text-danger 图标点缀。
 */
export function Toast({ open, message, duration = 3000, onClose }: ToastProps) {
  // 仅客户端挂载后才 portal：避免服务端/首帧水合不一致（同 confirm-dialog）
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMounted(true);
  }, []);

  // open 为 true 时起计时；message 变化重置（连续报错重新计时）
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(onClose, duration);
    return () => clearTimeout(t);
  }, [open, message, duration, onClose]);

  if (!mounted) return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          role="alert"
          className="fixed bottom-6 left-1/2 z-[60] flex max-w-[90vw] -translate-x-1/2 items-center gap-2 rounded-full border border-hairline bg-canvas px-4 py-2.5 text-sm text-ink shadow-xl"
          initial={{ opacity: 0, transform: "translateY(12px)" }}
          animate={{ opacity: 1, transform: "translateY(0px)" }}
          exit={{
            opacity: 0,
            transform: "translateY(12px)",
            transition: { duration: DUR.overlayOut, ease: EASE_OUT_STRONG },
          }}
          transition={{ duration: 0.18, ease: EASE_OUT_STRONG }}
        >
          <AlertCircle size={16} className="shrink-0 text-danger" />
          <span className="truncate">{message}</span>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

/**
 * 简易 toast 状态钩子：show(msg) 触发，open/message/close 交给 <Toast/>。
 * 适用于单条瞬时提示场景（如删除失败回显），不做队列。
 */
export function useToast() {
  const [message, setMessage] = useState<string | null>(null);
  const show = useCallback((msg: string) => setMessage(msg), []);
  const close = useCallback(() => setMessage(null), []);
  return { open: message !== null, message: message ?? "", show, close };
}
