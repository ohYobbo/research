"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Radio, Sparkles, X } from "lucide-react";
import { DUR, EASE_DRAWER, EASE_OUT_STRONG } from "@/lib/motion";
import { Skeleton } from "@/components/ui/skeleton";
import { fetchAiHot } from "@/lib/aihot/client";
import { formatRelativeTime } from "@/lib/aihot/format";
import {
  AIHOT_VIEWS,
  type AiHotEntry,
  type AiHotView,
} from "@/lib/aihot/types";

/** 固定的时效提示。上游按缓存窗口滚动，任何时候都不该被当成秒级实时看。 */
const FRESHNESS_HINT = "AI 热点非实时推送，约 1–5 分钟更新一次";
const FRESHNESS_DETAIL =
  "「热点」按有多少个独立信源在报同一件事排名，上游每 5 分钟聚合一次；" +
  "「最新」及各分类是近 7 天的条目流，约 1 分钟更新一次。" +
  "卡片时间取条目发布时间，上游没给时退回收录时间。";

const DEFAULT_VIEW: AiHotView = "hot";

/**
 * 侧栏「AI热点」入口 + 抽屉，位置在「热榜」正下方。
 *
 * 抽屉骨架（Portal、Esc / 点遮罩关闭、焦点接管、进出场动效）与 HotListPanel 同构，
 * 那些决定的理由见 `hot-list-panel.tsx` 的注释，此处不重复。**只记两处刻意的不同**：
 *
 * - **标签常驻，不等数据**。热榜的标签是从快照数据里长出来的（有哪个平台的数据才有哪个
 *   标签），这里的标签来自静态登记表。常驻的好处不只是版式稳定：某个视图拉失败时，
 *   用户还能直接切去别的视图，而不是被一屏错误堵死。
 * - **按视图惰性拉取 + 会话内缓存**。热榜是一次请求拿全平台、切标签纯本地；这里 7 个
 *   标签对应 7 次不同的上游查询，只能切到哪个拉哪个。拉过的存在 `entries` 里，
 *   切回去不再请求；但**每次重新打开抽屉都清空**——这是时效数据，第二次打开还给你
 *   十分钟前的缓存是错的。
 */
export function AiHotPanel() {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [view, setView] = useState<AiHotView>(DEFAULT_VIEW);
  /** 本次打开期间已拉到的各视图数据；未出现的键 = 尚未拉取（渲染骨架） */
  const [entries, setEntries] = useState<Partial<Record<AiHotView, AiHotEntry[]>>>(
    {},
  );
  const [error, setError] = useState<string | null>(null);
  const reduceMotion = useReducedMotion();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMounted(true);
  }, []);

  const openPanel = useCallback(() => {
    setView(DEFAULT_VIEW);
    setEntries({});
    setError(null);
    setOpen(true);
  }, []);

  const selectView = useCallback((next: AiHotView) => {
    setView(next);
    // 错误是上一个视图的，切走就该消失——否则新视图的骨架屏下方挂着一句无关的报错
    setError(null);
  }, []);

  // 打开 / 切标签时按需拉取（重置在事件处理里同步完成，effect 只做异步拉取）。
  // entries 进 deps 是安全的：它只在请求完成时变，而下面的早退保证已有数据不会重拉。
  useEffect(() => {
    if (!open || entries[view]) return;
    const controller = new AbortController();
    let alive = true;
    fetchAiHot({ view, signal: controller.signal })
      .then((d) => {
        if (alive) setEntries((prev) => ({ ...prev, [view]: d.entries }));
      })
      .catch((e: unknown) => {
        if (!alive || controller.signal.aborted) return;
        setError(e instanceof Error ? e.message : "读取 AI 热点失败");
      });
    return () => {
      alive = false;
      controller.abort();
    };
  }, [open, view, entries]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  useEffect(() => {
    if (open) drawerRef.current?.focus();
    else if (wasOpen.current) triggerRef.current?.focus();
    wasOpen.current = open;
  }, [open]);

  const current = entries[view];

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={openPanel}
        className="pressable flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium text-ink hover:bg-hairline active:bg-hairline"
      >
        <Sparkles size={16} />
        AI热点
      </button>

      {mounted &&
        createPortal(
          <AnimatePresence>
            {open && (
              <motion.div className="fixed inset-0 z-50">
                <motion.div
                  className="absolute inset-0 bg-black/40"
                  onClick={() => setOpen(false)}
                  data-testid="aihot-drawer-overlay"
                  aria-hidden
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0, transition: { duration: DUR.overlayOut } }}
                  transition={{ duration: DUR.backdrop }}
                />
                <motion.div
                  ref={drawerRef}
                  role="dialog"
                  aria-modal="true"
                  aria-label="AI热点"
                  tabIndex={-1}
                  className="absolute inset-y-0 right-0 flex w-full max-w-[630px] flex-col border-l border-hairline bg-canvas p-5 shadow-xl outline-none"
                  initial={
                    reduceMotion ? { opacity: 0 } : { transform: "translateX(100%)" }
                  }
                  animate={
                    reduceMotion ? { opacity: 1 } : { transform: "translateX(0%)" }
                  }
                  exit={
                    reduceMotion
                      ? { opacity: 0, transition: { duration: DUR.overlayOut } }
                      : {
                          transform: "translateX(100%)",
                          transition: {
                            duration: DUR.drawerOut,
                            ease: EASE_OUT_STRONG,
                          },
                        }
                  }
                  transition={{
                    duration: reduceMotion ? DUR.backdrop : DUR.drawerIn,
                    ease: EASE_DRAWER,
                  }}
                >
                  <div className="flex items-start justify-between">
                    <h2 className="text-base font-semibold text-ink">AI热点</h2>
                    <button
                      type="button"
                      onClick={() => setOpen(false)}
                      aria-label="关闭"
                      className="pressable hit-44 relative flex size-7 shrink-0 items-center justify-center rounded-md text-steel transition-colors hover:bg-surface hover:text-ink"
                    >
                      <X size={16} />
                    </button>
                  </div>

                  <ViewTabs active={view} onSelect={selectView} />

                  {/* overscroll-contain：滚到底不把滚动串给身后的对话区 */}
                  <div className="mt-3 min-h-0 flex-1 overflow-y-auto overscroll-contain pr-0.5">
                    {error ? (
                      <p className="enter-up mt-3 text-sm text-danger">{error}</p>
                    ) : !current ? (
                      <Skeleton rows={8} data-testid="ai-hot-skeleton" />
                    ) : current.length === 0 ? (
                      <p className="enter-up mt-3 text-sm text-steel">
                        这个分类暂时没有条目，换个标签看看。
                      </p>
                    ) : (
                      // key 让每个视图的数据落位时各播一次入场：切标签会真的去拉数据、
                      // 中间隔着骨架屏，内容凭空出现才是突兀的（热榜切标签是纯本地，故不重播）
                      <ul key={view} className="enter-up space-y-2">
                        {current.map((entry, i) => (
                          <EntryCard key={entry.id} entry={entry} rank={i + 1} />
                        ))}
                      </ul>
                    )}
                  </div>

                  <p
                    title={FRESHNESS_DETAIL}
                    className="mt-3 shrink-0 text-xs leading-relaxed text-steel"
                  >
                    {FRESHNESS_HINT}
                  </p>
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body,
        )}
    </>
  );
}

function ViewTabs({
  active,
  onSelect,
}: {
  active: AiHotView;
  onSelect: (view: AiHotView) => void;
}) {
  return (
    <div className="mt-4 flex shrink-0 flex-wrap gap-1.5">
      {AIHOT_VIEWS.map((v) => (
        <button
          key={v.id}
          type="button"
          onClick={() => onSelect(v.id)}
          className={`pressable rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
            active === v.id
              ? "bg-ink text-canvas"
              : "border border-hairline text-steel hover:text-ink"
          }`}
        >
          {v.label}
        </button>
      ))}
    </div>
  );
}

/**
 * 一条 = 一张卡片：**序号 + 标题（一行截断）+ 来源（下方）**，整张卡片就是原文链接
 * （新标签打开），无链接则退化为不可点卡片。与社媒热榜的 HotCard 同构，理由见那边。
 *
 * **七个视图共用同一种版式**，包括条目流。上游给条目流带了中文摘要，早先版本把它
 * 铺在标题下（line-clamp-2）——结果是同一个抽屉里切个标签卡片高度就变一倍，
 * 「一屏能扫几条」随视图漂移。榜单类界面的价值在于快速纵向扫描，版式恒定比多那两行
 * 信息更重要；想看详情点进去就是了。
 */
function EntryCard({ entry, rank }: { entry: AiHotEntry; rank: number }) {
  const relative = entry.timestamp ? formatRelativeTime(entry.timestamp) : "";
  const meta = [entry.source, relative].filter(Boolean).join(" · ");
  const shell =
    "flex items-start gap-3 rounded-xl border border-hairline bg-canvas px-3.5 py-3";

  const body = (
    <>
      <span
        className={`w-6 shrink-0 pt-0.5 text-xs font-semibold tabular-nums ${
          rank <= 3 ? "text-brand-text" : "text-steel"
        }`}
      >
        {rank}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-3">
          <span
            title={entry.title}
            className="min-w-0 flex-1 truncate text-sm text-charcoal"
          >
            {entry.title}
          </span>
          {entry.sourceCount !== undefined && (
            // 与热榜火苗同一个位置、同一档灰：一屏几十个绿色信号之后，强调色就不再是重点。
            // 强调色只留给前三名的名次。
            <span className="inline-flex shrink-0 items-center gap-1 text-xs text-steel">
              <Radio size={12} />
              <span className="tabular-nums">{entry.sourceCount} 源</span>
            </span>
          )}
        </span>
        {meta && <span className="mt-1.5 block text-xs text-steel">{meta}</span>}
      </span>
    </>
  );

  return (
    <li>
      {entry.url ? (
        <a
          href={entry.url}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`打开原文：${entry.title}`}
          className={`pressable ${shell} hover:bg-surface`}
        >
          {body}
        </a>
      ) : (
        <div className={shell}>{body}</div>
      )}
    </li>
  );
}
