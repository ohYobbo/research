"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Flame, X } from "lucide-react";
import { DUR, EASE_DRAWER, EASE_OUT_STRONG } from "@/lib/motion";
import { Tooltip } from "@/components/ui/tooltip";
import { Skeleton } from "@/components/ui/skeleton";
import { fetchHotTopics } from "@/lib/hot/client";
import { formatHotValue } from "@/lib/hot/format";
import type { HotBoard, HotTopicsResult } from "@/lib/hot/query";

/** 固定的时效提示。热榜按天抓一次快照，任何时候都不该被当成实时榜看。 */
const FRESHNESS_HINT = "各平台信息非实时采取，仅更新当日热榜数据";

/**
 * 侧栏「社媒热榜」入口 + 抽屉。结构沿用 DocumentsPanel 的先例（Portal 到 body、
 * Esc / 点遮罩关闭、motion 进出场），差别只在内容与入口位置（侧栏「新聊天」下方）。
 *
 * 两处刻意的设计：
 * - **时效必须能查到**。热榜的价值全在时效，被当成「今天的」就是有害的。所以底部常驻
 *   一句固定提示，每个平台标签 hover 给出自己的数据日期，完整口径（含滞后/缺失说明）
 *   放在底部提示的原生 title 里。
 * - **整张卡片就是原文入口**。榜单条目唯一有意义的动作是「去看看这条到底在说什么」，
 *   所以卡片本身即链接、新标签打开，不再另设跳转图标，也不与对话输入区发生交互。
 */
export function HotListPanel() {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [data, setData] = useState<HotTopicsResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [activePlatform, setActivePlatform] = useState<string | null>(null);
  const reduceMotion = useReducedMotion();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMounted(true);
  }, []);

  const openPanel = useCallback(() => {
    setData(null);
    setError(null);
    setActivePlatform(null);
    setOpen(true);
  }, []);

  // 打开时拉数据（重置在 openPanel 里同步完成，effect 只做异步拉取）
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    let alive = true;
    fetchHotTopics({ signal: controller.signal })
      .then((d) => {
        if (alive) setData(d);
      })
      .catch((e: unknown) => {
        if (!alive || controller.signal.aborted) return;
        setError(e instanceof Error ? e.message : "读取社媒热榜失败");
      });
    return () => {
      alive = false;
      controller.abort();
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

  // 焦点接管：声明了 aria-modal 就必须管焦点，否则键盘用户 Tab 会走进被遮罩盖住的界面。
  // 关闭时还给触发按钮（首次挂载不算「关闭」，用 wasOpen 挡掉，别在冷启动时抢焦点）。
  useEffect(() => {
    if (open) drawerRef.current?.focus();
    else if (wasOpen.current) triggerRef.current?.focus();
    wasOpen.current = open;
  }, [open]);

  // 单独 memo：`data?.boards ?? []` 直接写在下面的 deps 里会每次渲染都是新数组，
  // 把 current 的 memo 变成空转
  const boards = useMemo(() => data?.boards ?? [], [data]);
  // 「跨平台」是默认视图：多平台同现是最硬的「真热」信号
  const current = useMemo(
    () => boards.find((b) => b.platform === activePlatform) ?? null,
    [boards, activePlatform],
  );

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={openPanel}
        className="pressable flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium text-ink hover:bg-hairline active:bg-hairline"
      >
        <Flame size={16} />
        社媒热榜
      </button>

      {mounted &&
        createPortal(
          <AnimatePresence>
            {open && (
              <motion.div className="fixed inset-0 z-50">
                {/* 淡入淡出只给遮罩：它是一层雾，本来就该淡进淡出 */}
                <motion.div
                  className="absolute inset-0 bg-black/40"
                  onClick={() => setOpen(false)}
                  data-testid="hot-drawer-overlay"
                  aria-hidden
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0, transition: { duration: DUR.overlayOut } }}
                  transition={{ duration: DUR.backdrop }}
                />
                {/*
                  右侧全高抽屉，不是居中弹窗。居中弹窗会盖住输入框和对话区，而侧抽屉的
                  立意就是「身后的对话仍然看得见」——所以遮罩也**不加 backdrop-blur**：
                  糊掉身后内容既与这个立意自相矛盾，又是全视口的合成开销（Safari 尤甚）。

                  抽屉自身**只做横向位移、不淡入**：它是从屏幕外推进来的实体，边滑边半透明
                  是幽灵不是抽屉。位移距离是自身整宽，故用 drawerIn/EASE_DRAWER 这档
                  （iOS 抽屉曲线），而不是弹窗那档 160ms——同样的时长走 630px 只剩瞬移。
                  减弱动效偏好下退化为纯淡入：去掉位移、保留透明度。
                */}
                <motion.div
                  ref={drawerRef}
                  role="dialog"
                  aria-modal="true"
                  aria-label="社媒热榜"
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
                    <h2 className="text-base font-semibold text-ink">社媒热榜</h2>
                    <button
                      type="button"
                      onClick={() => setOpen(false)}
                      aria-label="关闭"
                      className="pressable hit-44 relative flex size-7 shrink-0 items-center justify-center rounded-md text-steel transition-colors hover:bg-surface hover:text-ink"
                    >
                      <X size={16} />
                    </button>
                  </div>

                  {/*
                    数据是异步到的：内容落位时给一次 .enter-up（200ms、8px、已在
                    prefers-reduced-motion 下自动关掉），否则整屏卡片是凭空炸出来的。
                    只在挂载时跑一次——切平台标签复用同一个容器，不会重播，
                    切换保持瞬时（这是本面板里重复频率最高的动作，越快越好）。
                  */}
                  {error ? (
                    <p className="enter-up mt-6 text-sm text-danger">{error}</p>
                  ) : data === null ? (
                    <Skeleton rows={8} className="mt-4" data-testid="hot-list-skeleton" />
                  ) : boards.length === 0 ? (
                    <p className="enter-up mt-6 text-sm text-steel">
                      暂时没有社媒热榜数据。可能是首次运行还在抓取，或服务端未配置抓取所需的密钥。
                    </p>
                  ) : (
                    <div className="enter-up flex min-h-0 flex-1 flex-col">
                      <PlatformTabs
                        boards={boards}
                        active={activePlatform}
                        onSelect={setActivePlatform}
                      />
                      {/* overscroll-contain：滚到底不把滚动串给身后的对话区 */}
                      <div className="mt-3 min-h-0 flex-1 overflow-y-auto overscroll-contain pr-0.5">
                        {current ? (
                          <BoardList board={current} />
                        ) : (
                          <CrossPlatformList topics={data.crossPlatformTopics} />
                        )}
                      </div>
                      {/*
                        时效说明常驻底部，不藏起来：拿不准数据是哪天的，榜单就是有害的。
                        这里只放一句固定的、任何时候都成立的话；完整口径（逐平台数据日期、
                        滞后与缺失说明）挂在 title 上，需要细节时 hover 即得——写满一屏
                        散文反而没人看。
                      */}
                      <p
                        title={data.coverage}
                        className="mt-3 shrink-0 text-xs leading-relaxed text-steel"
                      >
                        {FRESHNESS_HINT}
                      </p>
                    </div>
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

function PlatformTabs({
  boards,
  active,
  onSelect,
}: {
  boards: HotBoard[];
  active: string | null;
  onSelect: (platform: string | null) => void;
}) {
  return (
    <div className="mt-4 flex shrink-0 flex-wrap gap-1.5">
      {/* 与平台标签同构：只印名字。图标和条数都是噪音——切进去就看得到有多少条 */}
      <button
        type="button"
        onClick={() => onSelect(null)}
        className={`pressable rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
          active === null
            ? "bg-ink text-canvas"
            : "border border-hairline text-steel hover:text-ink"
        }`}
      >
        跨平台
      </button>
      {/*
        标签只印平台名，数据日期走 hover。日期是「需要时才查」的信息，常驻会让 8 个标签
        变成一排日期噪音；但它绝不能没有——不是最新一天的，tooltip 会明说「非当日」。
      */}
      {boards.map((board) => (
        <Tooltip
          key={board.platform}
          label={`数据日期 ${board.dataDate}${board.current ? "" : "（非当日）"}`}
        >
          <button
            type="button"
            onClick={() => onSelect(board.platform)}
            className={`pressable rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
              active === board.platform
                ? "bg-ink text-canvas"
                : "border border-hairline text-steel hover:text-ink"
            }`}
          >
            {board.label}
          </button>
        </Tooltip>
      ))}
    </div>
  );
}

/**
 * 一条榜单条目 = 一张卡片，**整张卡片就是原文链接**（新标签打开）。
 *
 * 三个决定：
 * - 不再另设跳转图标：一张卡片只有一个动作，图标只是把同一个动作切成两块可点区域。
 * - 平台榜是「序号 + 标题（左）+ 热度（右）」的单行结构，标题一行截断。行高恒定，
 *   一屏能扫的条数才恒定；标题长短不该改变卡片高度。
 * - 没有 url 的条目退化成不可点的卡片，而不是假装可点——上游偶尔不给链接。
 */
function HotCard({
  rank,
  title,
  hot,
  meta,
  url,
  top,
}: {
  /** 平台榜的名次；跨平台卡片不给（那里没有单一名次可言） */
  rank?: number;
  title: string;
  hot?: string;
  meta?: string;
  url?: string;
  /** 该榜前三名：唯一允许用强调色的位置 */
  top?: boolean;
}) {
  const shell =
    "flex items-center gap-3 rounded-xl border border-hairline bg-canvas px-3.5 py-3";
  const body = (
    <>
      {rank !== undefined && (
        <span
          className={`w-6 shrink-0 text-xs font-semibold tabular-nums ${
            top ? "text-brand-text" : "text-steel"
          }`}
        >
          {rank}
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-3">
          {/* 截断的标题必须还有地方能看全，故补 title（Tooltip 组件的注释也指明截断类用原生 title） */}
          <span
            title={title}
            className="min-w-0 flex-1 truncate text-sm text-charcoal"
          >
            {title}
          </span>
          {hot && (
            // 火苗不用强调色：一屏 20~50 个绿火苗之后强调绿就不再是重点、只是噪音。
            // 强调色留给「真的最热的那几条」（前三名的名次），热度本身用数值说话。
            <span className="inline-flex shrink-0 items-center gap-1 text-xs text-steel">
              <Flame size={12} />
              <span className="tabular-nums">{hot}</span>
            </span>
          )}
        </span>
        {meta && (
          <span className="mt-1.5 block text-xs text-steel">{meta}</span>
        )}
      </span>
    </>
  );
  return (
    <li>
      {url ? (
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`打开原文：${title}`}
          // 不写 transition-colors：.pressable 的 transition 是整块声明、必然压掉该
          // utility（见 globals.css 注释），颜色过渡已含在里面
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

function BoardList({ board }: { board: HotBoard }) {
  return (
    <ul className="space-y-2">
      {board.items.map((item) => (
        <HotCard
          key={`${item.rank}-${item.title}`}
          rank={item.rank}
          top={item.rank <= 3}
          title={item.title}
          // 热度按「万热度」统一（仅展示层，见 lib/hot/format.ts）；作者名不上卡片，
          // 否则只有小红书那一榜多出一行、卡片高度就不齐了
          {...(item.hot ? { hot: formatHotValue(item.hot) } : {})}
          {...(item.url ? { url: item.url } : {})}
        />
      ))}
    </ul>
  );
}

function CrossPlatformList({
  topics,
}: {
  topics: HotTopicsResult["crossPlatformTopics"];
}) {
  if (topics.length === 0) {
    return (
      <p className="px-1.5 py-4 text-sm text-steel">
        本次没有跨平台同时在榜的话题，可以按平台分别看。
      </p>
    );
  }
  return (
    <ul className="space-y-2">
      {topics.map((topic) => (
        <HotCard
          key={topic.title}
          title={topic.title}
          // 跨平台卡片没有单一名次，也没有可比的热度值，底部就摊开它**实际存在的**名次：
          // 各平台各在第几、最好第几、连续几天。三个原始事实并列，不合成任何评分
          // （见 lib/hot/trends.ts）。
          meta={`${topic.platforms
            .map((p) => `${p.label} ${p.rank}`)
            .join(" · ")} ｜ 最好第 ${topic.bestRank} 名 · 连续 ${topic.daysOnBoard} 天`}
          {...(topic.url ? { url: topic.url } : {})}
        />
      ))}
    </ul>
  );
}
