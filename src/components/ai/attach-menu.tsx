"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { DUR, EASE_OUT_STRONG } from "@/lib/motion";
import { Tooltip } from "@/components/ui/tooltip";
import { FileText, Plus } from "lucide-react";
import { UPLOAD_ACCEPT } from "@/lib/documents/accept";

export interface AttachMenuProps {
  disabled?: boolean;
  /** 用户选定文件后回调（上传/暂存/绑定由父层处理）。 */
  onPickFile: (file: File) => void;
}

/**
 * 输入框左侧「+」附加菜单（ChatGPT 风格）。点开弹出选项菜单，首期仅「文件上传」。
 * 菜单经 Portal 渲染（输入框玻璃药丸 overflow:hidden 会裁切内部弹层），按按钮位置朝上定位；
 * 滚动/缩放/点外部/Esc 即关。本组件只负责「选到文件」，不做上传。
 */
export function AttachMenu({ disabled, onPickFile }: AttachMenuProps) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; bottom: number } | null>(null);
  const [mounted, setMounted] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const close = () => setOpen(false);
    document.addEventListener("keydown", onKey);
    // 捕获阶段监听滚动：药丸 sticky，页面滚动后按钮位置变，菜单定位失效，直接关
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  function toggle() {
    const el = btnRef.current;
    if (el) {
      const r = el.getBoundingClientRect();
      setPos({ left: r.left, bottom: window.innerHeight - r.top + 8 });
    }
    setOpen((o) => !o);
  }

  function chooseFile() {
    setOpen(false);
    inputRef.current?.click();
  }

  function onChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // 清空：允许再次选同名文件
    if (file) onPickFile(file);
  }

  return (
    <>
      <Tooltip label="添加内容">
        <button
          ref={btnRef}
          type="button"
          onClick={toggle}
          disabled={disabled}
          aria-label="添加内容"
          className="pressable hit-44 relative flex size-9 shrink-0 items-center justify-center rounded-full text-steel transition-colors hover:bg-hairline hover:text-ink disabled:opacity-40"
        >
          <Plus size={20} />
        </button>
      </Tooltip>
      <input
        ref={inputRef}
        type="file"
        accept={UPLOAD_ACCEPT}
        data-testid="attach-file-input"
        className="hidden"
        onChange={onChange}
      />

      {mounted &&
        createPortal(
          <AnimatePresence>
            {open && pos && (
              <>
                <div
                  className="fixed inset-0 z-40"
                  aria-hidden
                  onClick={() => setOpen(false)}
                />
                <motion.div
                  role="menu"
                  className="fixed z-50 min-w-44 rounded-xl border border-hairline bg-canvas p-1 shadow-lg"
                  // origin-aware：菜单从触发按钮所在角（左下）展开，而非默认中心
                  style={{ left: pos.left, bottom: pos.bottom, transformOrigin: "bottom left" }}
                  initial={{ opacity: 0, transform: "translateY(4px) scale(0.96)" }}
                  animate={{ opacity: 1, transform: "translateY(0px) scale(1)" }}
                  exit={{
                    opacity: 0,
                    transform: "translateY(4px) scale(0.96)",
                    transition: { duration: DUR.overlayOut, ease: EASE_OUT_STRONG },
                  }}
                  transition={{ duration: DUR.menu, ease: EASE_OUT_STRONG }}
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={chooseFile}
                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-ink transition-colors hover:bg-surface"
                  >
                    <FileText size={16} className="text-steel" />
                    文件上传
                  </button>
                </motion.div>
              </>
            )}
          </AnimatePresence>,
          document.body,
        )}
    </>
  );
}
