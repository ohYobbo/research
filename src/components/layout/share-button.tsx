"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { DUR, EASE_OUT_STRONG } from "@/lib/motion";
import { Tooltip } from "@/components/ui/tooltip";
import { ArrowLeft, Check, Copy, Share2, Trash2 } from "lucide-react";
import type { ChatMessage } from "@/lib/ai/types";
import {
  createSharedTurn,
  deleteSharedTurn,
  listSharedTurns,
  type SharedTurnSummary,
} from "@/lib/history/shares";
import { Spinner } from "@/components/ui/spinner";
import type { SharedTurnDraft } from "./conversation-meta-context";

export interface ShareButtonProps {
  /** 要分享的当前轮（问/答 + 该轮来源/附件） */
  turn: SharedTurnDraft;
}

/** 把当前轮拼成快照要存的 [user, assistant] 两条消息 */
function turnToMessages(turn: SharedTurnDraft): ChatMessage[] {
  return [
    {
      role: "user",
      content: turn.question,
      ...(turn.attachments && turn.attachments.length > 0
        ? { attachments: turn.attachments }
        : {}),
    },
    {
      role: "assistant",
      content: turn.answer,
      ...(turn.sources && turn.sources.length > 0
        ? { sources: turn.sources }
        : {}),
    },
  ];
}

/**
 * 顶栏分享入口（仅 owner、仅会话页可见）：分享「当前正在查看的那一轮」问答。
 * 无需开启开关——点击即把该轮定格成单轮快照，生成 /share/{快照id} 链接：
 * 任何人（含未登录）可打开查看；登录后可基于它继续对话（生成各自的会话）。
 * 每次打开都重新生成，确保链接对应的是当前所在轮。
 */
export function ShareButton({ turn }: ShareButtonProps) {
  const [open, setOpen] = useState(false);
  // 本次生成的快照 id（null = 尚未生成）。打开弹窗即重置，避免沿用上一轮的链接。
  const [linkId, setLinkId] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [copied, setCopied] = useState(false);
  const [mounted, setMounted] = useState(false);
  // 弹窗视图：share = 分享当前轮（默认）；manage = 管理我的分享（列表 + 撤销）
  const [view, setView] = useState<"share" | "manage">("share");
  const [shares, setShares] = useState<SharedTurnSummary[] | null>(null);
  const [manageError, setManageError] = useState<string | null>(null);
  // 两步撤销：先点「撤销」进入确认态，再点「确认」才删
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  const link =
    linkId && typeof window !== "undefined"
      ? `${window.location.origin}/share/${linkId}`
      : "";

  function openDialog() {
    setLinkId(null);
    setCopied(false);
    setView("share");
    setOpen(true);
  }

  function openManage() {
    setView("manage");
    setShares(null);
    setManageError(null);
    setConfirmId(null);
    listSharedTurns()
      .then(setShares)
      .catch((e) =>
        setManageError(e instanceof Error ? e.message : "加载分享列表失败"),
      );
  }

  async function revoke(id: string) {
    setRevokingId(id);
    try {
      await deleteSharedTurn(id);
      setShares((prev) => prev?.filter((s) => s.id !== id) ?? prev);
      // 撤销的正是本次弹窗刚生成的链接：清掉已生成态，避免展示失效链接
      if (id === linkId) setLinkId(null);
    } catch (e) {
      setManageError(e instanceof Error ? e.message : "撤销失败，请重试");
    } finally {
      setRevokingId(null);
      setConfirmId(null);
    }
  }

  async function writeClipboard(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // 剪贴板不可用（如非安全上下文）时静默：链接已展示，用户可手动复制
    }
  }

  async function copyShareLink(id: string) {
    try {
      await navigator.clipboard.writeText(
        `${window.location.origin}/share/${id}`,
      );
      setCopiedId(id);
      window.setTimeout(
        () => setCopiedId((cur) => (cur === id ? null : cur)),
        1600,
      );
    } catch {
      // 同 writeClipboard：静默
    }
  }

  async function generateAndCopy() {
    setPending(true);
    try {
      const id = await createSharedTurn({
        title: turn.question || "分享的问答",
        messages: turnToMessages(turn),
      });
      setLinkId(id);
      await writeClipboard(`${window.location.origin}/share/${id}`);
    } catch {
      // 生成失败：保持未生成态，不抛断 UI
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <Tooltip label="分享">
        <button
          type="button"
          onClick={openDialog}
          aria-label="分享"
          className="pressable hit-44 relative flex size-8 items-center justify-center rounded-lg text-steel transition-colors hover:bg-hairline hover:text-ink"
        >
          <Share2 size={18} />
        </button>
      </Tooltip>

      {mounted &&
        createPortal(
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
                  onClick={() => setOpen(false)}
                  aria-hidden
                />
                <motion.div
                  role="dialog"
                  aria-modal="true"
                  aria-label={view === "share" ? "分享这轮问答" : "管理我的分享"}
                  className="relative w-full max-w-md rounded-2xl border border-hairline bg-canvas p-5 shadow-xl"
                  initial={{ opacity: 0, transform: "translateY(8px) scale(0.96)" }}
                  animate={{ opacity: 1, transform: "translateY(0px) scale(1)" }}
                  exit={{
                    opacity: 0,
                    transform: "translateY(8px) scale(0.96)",
                    transition: { duration: DUR.overlayOut, ease: EASE_OUT_STRONG },
                  }}
                  transition={{ duration: DUR.overlayIn, ease: EASE_OUT_STRONG }}
                >
                  {view === "share" ? (
                    <>
                      <h2 className="text-base font-semibold text-ink">
                        分享这轮问答
                      </h2>
                      <p className="mt-1.5 text-sm text-steel">
                        生成链接分享当前这轮问答。任何人都可打开查看；登录后可基于它继续对话（生成自己的会话）。
                      </p>

                      {linkId ? (
                        <div className="mt-4 flex items-center gap-2 rounded-xl border border-hairline bg-surface px-3 py-2">
                          <span className="min-w-0 flex-1 truncate text-sm text-charcoal">
                            {link}
                          </span>
                          <button
                            type="button"
                            onClick={() => writeClipboard(link)}
                            className="pressable flex shrink-0 items-center gap-1 rounded-full bg-ink px-3 py-1.5 text-xs font-semibold text-canvas transition-opacity hover:opacity-90"
                          >
                            {copied ? <Check size={13} /> : <Copy size={13} />}
                            {copied ? "已复制" : "复制"}
                          </button>
                        </div>
                      ) : null}

                      <div className="mt-5 flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={openManage}
                          className="text-sm text-steel underline-offset-4 transition-colors hover:text-ink hover:underline"
                        >
                          管理我的分享
                        </button>
                        {linkId ? (
                          <button
                            type="button"
                            onClick={() => setOpen(false)}
                            className="pressable rounded-full border border-hairline px-4 py-1.5 text-sm font-medium text-ink transition-colors hover:bg-surface"
                          >
                            完成
                          </button>
                        ) : (
                          <div className="flex gap-2">
                            <button
                              type="button"
                              onClick={() => setOpen(false)}
                              className="pressable rounded-full border border-hairline px-4 py-1.5 text-sm font-medium text-ink transition-colors hover:bg-surface"
                            >
                              取消
                            </button>
                            <button
                              type="button"
                              onClick={generateAndCopy}
                              disabled={pending}
                              className="pressable rounded-full bg-ink px-4 py-1.5 text-sm font-semibold text-canvas transition-opacity hover:opacity-90 disabled:opacity-60"
                            >
                              生成并复制链接
                            </button>
                          </div>
                        )}
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setView("share")}
                          aria-label="返回分享"
                          className="pressable hit-44 relative flex size-7 items-center justify-center rounded-md text-steel transition-colors hover:bg-hairline hover:text-ink"
                        >
                          <ArrowLeft size={16} />
                        </button>
                        <h2 className="text-base font-semibold text-ink">
                          管理我的分享
                        </h2>
                      </div>
                      <p className="mt-1.5 text-sm text-steel">
                        撤销后对应链接立即失效，且不可恢复。
                      </p>
                      {manageError && (
                        <p className="mt-3 text-sm text-danger">{manageError}</p>
                      )}

                      <div className="mt-4 max-h-72 overflow-y-auto">
                        {shares === null && !manageError ? (
                          <div className="flex justify-center py-2">
                            <Spinner />
                          </div>
                        ) : (shares ?? []).length === 0 && !manageError ? (
                          <p className="py-2 text-sm text-steel">
                            还没有分享过内容
                          </p>
                        ) : (
                          <ul className="flex flex-col gap-1.5">
                            {(shares ?? []).map((s) => {
                              const revoking = revokingId === s.id;
                              const confirming = confirmId === s.id;
                              return (
                                <li
                                  key={s.id}
                                  className="flex items-center gap-2 rounded-xl border border-hairline px-3 py-2"
                                >
                                  <div className="min-w-0 flex-1">
                                    <p
                                      className="truncate text-sm text-ink"
                                      title={s.title}
                                    >
                                      {s.title}
                                    </p>
                                    <p className="text-xs text-steel">
                                      {new Date(s.createdAt).toLocaleDateString()}
                                    </p>
                                  </div>
                                  {confirming ? (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() => revoke(s.id)}
                                        disabled={revoking}
                                        className="pressable rounded-full bg-danger px-3 py-1 text-xs font-semibold text-canvas transition-opacity hover:opacity-90 disabled:opacity-60"
                                      >
                                        {revoking ? "撤销中…" : "确认撤销"}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmId(null)}
                                        disabled={revoking}
                                        className="pressable rounded-full border border-hairline px-3 py-1 text-xs font-medium text-ink transition-colors hover:bg-surface disabled:opacity-60"
                                      >
                                        取消
                                      </button>
                                    </>
                                  ) : (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() => copyShareLink(s.id)}
                                        aria-label={`复制链接 ${s.title}`}
                                        className="pressable flex size-7 shrink-0 items-center justify-center rounded-md text-steel transition-colors hover:bg-hairline hover:text-ink"
                                      >
                                        {copiedId === s.id ? (
                                          <Check size={14} />
                                        ) : (
                                          <Copy size={14} />
                                        )}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmId(s.id)}
                                        aria-label={`撤销分享 ${s.title}`}
                                        className="flex size-7 shrink-0 items-center justify-center rounded-md text-steel transition-colors hover:bg-hairline hover:text-danger"
                                      >
                                        <Trash2 size={14} />
                                      </button>
                                    </>
                                  )}
                                </li>
                              );
                            })}
                          </ul>
                        )}
                      </div>

                      <div className="mt-5 flex justify-end">
                        <button
                          type="button"
                          onClick={() => setOpen(false)}
                          className="pressable rounded-full border border-hairline px-4 py-1.5 text-sm font-medium text-ink transition-colors hover:bg-surface"
                        >
                          完成
                        </button>
                      </div>
                    </>
                  )}
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body,
        )}
    </>
  );
}
