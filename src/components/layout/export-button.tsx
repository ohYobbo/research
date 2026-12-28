"use client";

import { useState } from "react";
import { FileDown, Loader2 } from "lucide-react";
import { Tooltip } from "@/components/ui/tooltip";
import type { SharedTurnDraft } from "./conversation-meta-context";

export interface ExportButtonProps {
  /** 要导出的当前轮（问/答 + 该轮来源） */
  turn: SharedTurnDraft;
}

/**
 * 顶栏导出入口（仅 owner、仅会话页可见，与分享同门控）：把「当前正在查看的那一轮」
 * 研究回答导出为精美 PDF，后端渲染后浏览器直接下载。一期只出 PDF；二期加 PPT 时
 * 此处升级为下拉菜单。
 */
export function ExportButton({ turn }: ExportButtonProps) {
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  async function exportPdf() {
    if (pending) return;
    setPending(true);
    setFailed(false);
    try {
      const res = await fetch("/api/export/pdf", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          question: turn.question,
          answer: turn.answer,
          sources: turn.sources,
        }),
      });
      if (!res.ok) throw new Error(`export failed: ${res.status}`);
      const blob = await res.blob();
      const filename =
        filenameFromDisposition(res.headers.get("content-disposition")) ?? "研究报告.pdf";
      triggerDownload(blob, filename);
    } catch {
      // 失败短暂提示（同 ShareButton 的容错风格：不抛断 UI）
      setFailed(true);
      window.setTimeout(() => setFailed(false), 2400);
    } finally {
      setPending(false);
    }
  }

  const label = failed ? "导出失败，点击重试" : "导出 PDF";
  return (
    <Tooltip label={label}>
      <button
        type="button"
        onClick={exportPdf}
        disabled={pending}
        aria-label={label}
        className={
          "pressable hit-44 relative flex size-8 items-center justify-center rounded-lg transition-colors disabled:opacity-60 " +
          (failed
            ? "text-danger hover:bg-hairline"
            : "text-steel hover:bg-hairline hover:text-ink")
        }
      >
        {pending ? <Loader2 size={18} className="animate-spin" /> : <FileDown size={18} />}
      </button>
    </Tooltip>
  );
}

/** 从 Content-Disposition 解析下载文件名：优先 filename*（UTF-8），回退 filename。 */
function filenameFromDisposition(cd: string | null): string | null {
  if (!cd) return null;
  const star = cd.match(/filename\*=UTF-8''([^;]+)/i);
  if (star) {
    try {
      return decodeURIComponent(star[1]);
    } catch {
      // 编码异常则退回 ASCII 名
    }
  }
  const plain = cd.match(/filename="([^"]+)"/i);
  return plain ? plain[1] : null;
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
