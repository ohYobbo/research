"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { DUR, EASE_OUT_STRONG } from "@/lib/motion";
import { Tooltip } from "@/components/ui/tooltip";
import { FileSpreadsheet, FileText, Trash2, Upload, X } from "lucide-react";
import {
  deleteDocument,
  listDocuments,
  uploadDocument,
} from "@/lib/documents/client";
import type { DocumentSummary } from "@/lib/documents/types";
import { UPLOAD_ACCEPT, type SourceType } from "@/lib/documents/accept";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Spinner } from "@/components/ui/spinner";
import { Skeleton } from "@/components/ui/skeleton";

/** 单篇文档的状态文案：处理中 / 已就绪(段数或已就绪) / 失败。失败用 danger，其余用 steel。 */
function StatusBadge({ doc }: { doc: DocumentSummary }) {
  if (doc.status === "processing") {
    return <span className="text-xs text-steel">处理中…</span>;
  }
  if (doc.status === "error") {
    return <span className="text-xs text-danger">解析失败</span>;
  }
  // ready：入 RAG 的显示段数；走全文投喂的（chunk_count 0）显示「已就绪」
  return (
    <span className="text-xs text-steel">
      {doc.chunkCount > 0 ? `${doc.chunkCount} 段` : "已就绪"}
    </span>
  );
}

/** 按文件格式选列表图标：表格类用 FileSpreadsheet，其余用 FileText。 */
function DocIcon({ type }: { type?: SourceType }) {
  const Icon = type === "xlsx" || type === "csv" ? FileSpreadsheet : FileText;
  return <Icon size={16} className="shrink-0 text-steel" />;
}

/**
 * 顶栏文档库入口：上传 / 列表 / 状态 / 删除。文档上传后，提问时模型可通过
 * knowledge_search 检索其中内容作答（见 /api/chat 与 /api/documents）。
 * 结构沿用 ShareButton：Portal 到 body 的极简弹层，Esc / 点遮罩关闭。
 */
export function DocumentsPanel() {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<DocumentSummary[] | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<DocumentSummary | null>(
    null,
  );
  const [mounted, setMounted] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMounted(true);
  }, []);

  function openPanel() {
    setUploadError(null);
    setItems(null);
    setOpen(true);
  }

  // 打开时拉取列表（重置在 openPanel 里同步完成，effect 仅做异步拉取）。
  useEffect(() => {
    if (!open) return;
    let alive = true;
    listDocuments()
      .then((d) => {
        if (alive) setItems(d);
      })
      .catch(() => {
        if (alive) setItems([]);
      });
    return () => {
      alive = false;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  async function refresh() {
    try {
      setItems(await listDocuments());
    } catch {
      setItems([]);
    }
  }

  async function onFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // 清空：允许再次选择同名文件触发 change
    if (!file) return;
    setUploadError(null);
    setUploading(true);
    try {
      await uploadDocument(file);
      await refresh();
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "上传失败");
    } finally {
      setUploading(false);
    }
  }

  async function confirmDelete() {
    const target = pendingDelete;
    setPendingDelete(null);
    if (!target) return;
    setItems((prev) => prev?.filter((d) => d.id !== target.id) ?? prev);
    try {
      await deleteDocument(target.id);
    } catch {
      refresh(); // 失败则重新拉取还原
    }
  }

  return (
    <>
      <Tooltip label="文档">
        <button
          type="button"
          onClick={openPanel}
          aria-label="文档"
          className="pressable hit-44 relative flex size-8 items-center justify-center rounded-lg text-steel transition-colors hover:bg-hairline hover:text-ink"
        >
          <FileText size={18} />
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
                  aria-label="文档库"
                  className="relative flex max-h-[80vh] w-full max-w-md flex-col rounded-2xl border border-hairline bg-canvas p-5 shadow-xl"
                  initial={{ opacity: 0, transform: "translateY(8px) scale(0.96)" }}
                  animate={{ opacity: 1, transform: "translateY(0px) scale(1)" }}
                  exit={{
                    opacity: 0,
                    transform: "translateY(8px) scale(0.96)",
                    transition: { duration: DUR.overlayOut, ease: EASE_OUT_STRONG },
                  }}
                  transition={{ duration: DUR.overlayIn, ease: EASE_OUT_STRONG }}
                >
                  <div className="flex items-start justify-between">
                    <div>
                      <h2 className="text-base font-semibold text-ink">文档库</h2>
                      <p className="mt-1.5 text-sm text-steel">
                        上传文档后，提问时可据其内容作答（支持 .txt / .md / .docx / .xlsx / .pdf）。
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setOpen(false)}
                      aria-label="关闭"
                      className="pressable hit-44 relative flex size-7 shrink-0 items-center justify-center rounded-md text-steel transition-colors hover:bg-surface hover:text-ink"
                    >
                      <X size={16} />
                    </button>
                  </div>

                  {/* 上传区 */}
                  <input
                    ref={inputRef}
                    type="file"
                    accept={UPLOAD_ACCEPT}
                    data-testid="doc-file-input"
                    className="hidden"
                    onChange={onFileChange}
                  />
                  <button
                    type="button"
                    onClick={() => inputRef.current?.click()}
                    disabled={uploading}
                    className="pressable mt-4 flex items-center justify-center gap-2 rounded-xl border border-dashed border-hairline bg-surface px-4 py-3 text-sm font-medium text-steel transition-colors hover:border-ink hover:text-ink disabled:opacity-60"
                  >
                    {uploading ? (
                      <Spinner label="上传中" />
                    ) : (
                      <>
                        <Upload size={15} />
                        选择文件上传
                      </>
                    )}
                  </button>
                  {uploadError && (
                    <p className="mt-2 text-xs text-danger">{uploadError}</p>
                  )}

                  {/* 列表 */}
                  <div className="mt-4 min-h-0 flex-1 overflow-y-auto">
                    {items === null ? (
                      <Skeleton rows={4} className="px-3 py-2" data-testid="documents-list-skeleton" />
                    ) : items.length === 0 ? (
                      <p className="py-6 text-center text-sm text-steel">
                        暂无文档，上传后即可在提问时检索其中内容。
                      </p>
                    ) : (
                      <ul className="flex flex-col gap-1">
                        {items.map((doc) => (
                          <li
                            key={doc.id}
                            className="group flex items-center gap-2 rounded-xl border border-hairline bg-surface px-3 py-2.5"
                          >
                            <DocIcon type={doc.sourceType} />
                            <div className="min-w-0 flex-1">
                              <p
                                title={doc.title}
                                className="truncate text-sm text-ink"
                              >
                                {doc.title}
                              </p>
                              <StatusBadge doc={doc} />
                            </div>
                            <button
                              type="button"
                              onClick={() => setPendingDelete(doc)}
                              aria-label="删除文档"
                              className="pressable hit-44 relative flex size-7 shrink-0 items-center justify-center rounded-md text-steel opacity-0 transition hover:bg-canvas hover:text-danger focus-visible:opacity-100 group-hover:opacity-100"
                            >
                              <Trash2 size={14} />
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body,
        )}

      <ConfirmDialog
        open={!!pendingDelete}
        title="删除文档"
        description={
          pendingDelete
            ? `将删除「${pendingDelete.title}」及其向量片段，此操作不可恢复。`
            : undefined
        }
        confirmLabel="删除"
        danger
        onConfirm={confirmDelete}
        onCancel={() => setPendingDelete(null)}
      />
    </>
  );
}
