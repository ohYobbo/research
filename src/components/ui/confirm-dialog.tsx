"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { DUR, EASE_OUT_STRONG } from "@/lib/motion";

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** 危险操作（如删除）：确认按钮用红色 */
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * 项目风格的确认弹窗（react-bits 无现成弹窗组件，自建）：
 * Portal 到 body（避开侧边栏 overflow 裁剪）、半透明遮罩 + 居中卡片、
 * motion 淡入缩放、Esc / 点遮罩取消。用项目 token，贴合主应用极简风。
 */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = "确定",
  cancelLabel = "取消",
  danger = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  // 仅客户端挂载后才 portal：服务端与首帧都渲染 null，避免 open 初始为 true 时的水合不一致
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onCancel]);

  if (!mounted) return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, transition: { duration: DUR.overlayOut } }}
          transition={{ duration: DUR.backdrop }}
        >
          <div
            className="absolute inset-0 bg-black/40 backdrop-blur-sm"
            onClick={onCancel}
            aria-hidden
          />
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label={title}
            className="relative w-full max-w-sm rounded-2xl border border-hairline bg-canvas p-5 shadow-xl"
            initial={{ opacity: 0, transform: "translateY(8px) scale(0.96)" }}
            animate={{ opacity: 1, transform: "translateY(0px) scale(1)" }}
            exit={{
              opacity: 0,
              transform: "translateY(8px) scale(0.96)",
              transition: { duration: DUR.overlayOut, ease: EASE_OUT_STRONG },
            }}
            transition={{ duration: DUR.overlayIn, ease: EASE_OUT_STRONG }}
          >
            <h2 className="text-base font-semibold text-ink">{title}</h2>
            {description && (
              <p className="mt-1.5 text-sm text-steel">{description}</p>
            )}
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={onCancel}
                className="pressable rounded-full border border-hairline px-4 py-1.5 text-sm font-medium text-ink transition-colors hover:bg-surface"
              >
                {cancelLabel}
              </button>
              <button
                type="button"
                onClick={onConfirm}
                className={`pressable rounded-full px-4 py-1.5 text-sm font-semibold text-canvas transition-opacity hover:opacity-90 ${
                  danger ? "bg-danger" : "bg-ink"
                }`}
              >
                {confirmLabel}
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
