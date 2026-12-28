"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Pencil, Trash2 } from "lucide-react";
import {
  deleteConversation,
  listConversations,
  renameConversation,
} from "@/lib/history/conversations";
import type { ConversationSummary } from "@/lib/history/types";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Toast, useToast } from "@/components/ui/toast";
import { Skeleton } from "@/components/ui/skeleton";
import { useActiveConversation } from "./active-conversation-context";
import { useInfiniteScroll } from "./use-infinite-scroll";

/** 翻页请求的超时预算：滚动触发的请求悬挂时得能落到失败态，否则自动加载会静默停摆 */
const LOAD_MORE_TIMEOUT_MS = 10_000;

/**
 * 超时即 reject。底层请求不会被取消——postgrest-js 支持 `.abortSignal()`，但 `listConversations`
 * 没把 signal 透出来，所以这里只是不再采纳它的结果（代价是丢弃一次 SELECT，良性）。
 */
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

export interface ConversationListProps {
  /** 当前高亮的会话 id */
  activeId: string | null;
  /** 自增触发重新拉取 */
  refreshKey: number;
  /** 删除发起时通知上层（用于内容页乐观切走，与接口结果无关） */
  onDeleted?: (id: string) => void;
  /** 点选会话完成导航后通知上层（用于移动端关抽屉；桌面端为 no-op） */
  onNavigate?: () => void;
}

/**
 * 侧边栏历史会话列表：拉取、点选回显、当前项高亮、内联重命名、删除（确认弹窗）。
 * items === null 表示加载中；[] 表示空。重命名乐观更新本地列表，失败回滚。
 * 删除不乐观移除：确认后该项置禁用态（置灰不可点），接口成功才消失，失败则恢复并弹 toast。
 * 会话项普通左键不走路由导航，改由 openConversation 做 pushState 同壳即时换视图
 * （URL/高亮/骨架瞬间出现，零服务端往返、不受冷启动影响）；<Link href> 仅作 cmd/中键新开
 * 与无 JS 兜底，故关掉 prefetch（左键已不再走该路由，预取纯属浪费且会打冷启动的服务端）。
 * 翻页走滚动自动加载（列表末尾哨兵 + IntersectionObserver），常态下没有「加载更多」按钮。
 */
export function ConversationList({
  activeId,
  refreshKey,
  onDeleted,
  onNavigate,
}: ConversationListProps) {
  const [items, setItems] = useState<ConversationSummary[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  // 上一次自动加载失败：停掉自动触发，改挂手动重试（否则哨兵还在视口里，会一路重试打接口）
  const [loadMoreFailed, setLoadMoreFailed] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [pendingDelete, setPendingDelete] =
    useState<ConversationSummary | null>(null);
  // 删除中的会话 id（接口 pending）：对应项置禁用态，不从列表移除
  const [deletingIds, setDeletingIds] = useState<Set<string>>(() => new Set());
  const toast = useToast();
  const { openConversation } = useActiveConversation();
  const scrollRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  // 翻页游标：取「最近一次返回页的最后一条」的 updatedAt，而不是渲染列表的最后一条。
  // 整页都被去重滤掉时渲染列表原样不动，若还从它取游标就会一直请求同一页——
  // 点击时代顶多多点一下，自动加载下就是死循环。
  const cursorRef = useRef<string | null>(null);
  // 重入护栏必须是 ref：loadingMore 是 state，同一帧内两次 IO 回调读到的是同一个旧值，挡不住并发。
  const loadingRef = useRef(false);
  // 代次：每次 refresh 自增。翻页请求在途时若发生 refresh，回来的那份属于上一代，
  // 必须整份丢弃——否则它会把刚刷新出来的 items / hasMore / 游标全盖回旧值
  // （最毒的是把 hasMore 关死：哨兵被撤，本次会话内再也翻不动）。
  const genRef = useRef(0);

  // refresh（新会话/续问/重命名后）重置回第一页：最新会话必在页首，
  // 已翻出的更早页折叠回去，代价可接受、状态简单。
  useEffect(() => {
    let alive = true;
    genRef.current += 1;
    listConversations()
      .then((page) => {
        if (!alive) return;
        setItems(page.items);
        setHasMore(page.hasMore);
        setLoadMoreFailed(false);
        cursorRef.current = page.items[page.items.length - 1]?.updatedAt ?? null;
      })
      .catch(() => {
        if (!alive) return;
        // 首页都没拉到就必须把翻页一并停掉：只置空列表会留下 hasMore=true + 陈旧游标，
        // 空列表让哨兵直接进视口 → 自动翻页把「更早的一页」灌进空列表，
        // 用户看到的是一份缺了最新一页的历史，且毫无提示。
        setItems([]);
        setHasMore(false);
        cursorRef.current = null;
      });
    return () => {
      alive = false;
    };
  }, [refreshKey]);

  // 取下一页并追加；按 id 去重（翻页间隙里某条更早的会话被续问顶到首页时，
  // 可能在两页各出现一次）。常态由哨兵自动触发，失败后可由重试按钮手动触发。
  async function loadMore() {
    const cursor = cursorRef.current;
    if (!cursor || loadingRef.current) return;
    const gen = genRef.current;
    // 两个方向都要挡，缺一不可：
    // - gen 变了 = 我发出后才开始 refresh；
    // - cursorRef 变了 = refresh 早就在途、我发出时 gen 已是新值，但它比我先落地。
    //   （cursorRef 只被 refresh 的 then/catch 与 loadMore 自己的成功分支写，
    //   而 loadingRef 保证同一时刻只有一个 loadMore、此刻尚未写它 ⇒ 判据精确不误杀。）
    const isStale = () => gen !== genRef.current || cursorRef.current !== cursor;
    loadingRef.current = true;
    setLoadingMore(true);
    setLoadMoreFailed(false);
    try {
      // 显式超时（app/CLAUDE.md 跨项目规范 #1）：supabase-js 的 fetch 既无 timeout 也无
      // abort，请求悬挂时 loadingRef/loadingMore 会永远停在 true → enabled 恒 false →
      // observer 不再重连 → 自动加载彻底停摆，而重试按钮只在失败态才出现，用户毫无出路。
      // 超时按失败处理，落到既有的重试按钮上。
      const page = await withTimeout(
        listConversations({ before: cursor }),
        LOAD_MORE_TIMEOUT_MS,
      );
      if (isStale()) return; // 期间发生过 refresh，这份响应已过期
      cursorRef.current =
        page.items[page.items.length - 1]?.updatedAt ?? cursor;
      setItems((prev) => {
        const seen = new Set((prev ?? []).map((c) => c.id));
        return [...(prev ?? []), ...page.items.filter((c) => !seen.has(c.id))];
      });
      // 空页 = 游标已推不动，直接收尾，免得 hasMore 恒真时空转
      setHasMore(page.items.length > 0 && page.hasMore);
    } catch {
      if (isStale()) return;
      setLoadMoreFailed(true);
      toast.show("加载更多失败，请重试");
    } finally {
      loadingRef.current = false;
      setLoadingMore(false);
    }
  }

  useInfiniteScroll({
    rootRef: scrollRef,
    targetRef: sentinelRef,
    enabled: hasMore && !loadingMore && !loadMoreFailed,
    onReachEnd: loadMore,
  });

  function startRename(c: ConversationSummary) {
    setEditingId(c.id);
    setDraft(c.title);
  }

  // Enter 提交；Esc / 失焦取消（不保存）。提交走乐观更新 + 失败回滚。
  async function commitRename(id: string) {
    const title = draft.trim();
    const current = items?.find((c) => c.id === id);
    setEditingId(null);
    if (!title || !current || title === current.title) return;
    setItems((prev) =>
      prev?.map((c) => (c.id === id ? { ...c, title } : c)) ?? prev,
    );
    try {
      await renameConversation(id, title);
    } catch {
      setItems((prev) =>
        prev?.map((c) => (c.id === id ? { ...c, title: current.title } : c)) ??
        prev,
      );
    }
  }

  async function confirmDelete() {
    const target = pendingDelete;
    setPendingDelete(null);
    if (!target) return;
    // 内容页乐观更新：若删的正是当前会话，立即切到新会话空态（不等接口）
    onDeleted?.(target.id);
    // 侧栏不乐观移除：先置禁用态，接口成功才消失，失败则恢复并提示
    setDeletingIds((prev) => new Set(prev).add(target.id));
    try {
      await deleteConversation(target.id);
      setItems((prev) => prev?.filter((c) => c.id !== target.id) ?? prev);
    } catch (err) {
      toast.show(err instanceof Error ? err.message : "删除失败，请重试");
    } finally {
      setDeletingIds((prev) => {
        const next = new Set(prev);
        next.delete(target.id);
        return next;
      });
    }
  }

  return (
    <div className="mt-4 flex min-h-0 flex-1 flex-col px-3">
      <p className="px-1 pb-2 text-xs font-medium text-steel">最近</p>
      <div
        ref={scrollRef}
        data-testid="conversation-list-scroll"
        className="flex-1 overflow-y-auto"
      >
        {items === null ? (
          <Skeleton rows={6} className="px-2 py-2" data-testid="conversation-list-skeleton" />
        ) : items.length === 0 ? (
          <p className="px-1 py-2 text-sm text-steel">暂无历史记录</p>
        ) : (
          <ul className="flex flex-col gap-0.5">
            {items.map((c) => {
              const active = c.id === activeId;
              const deleting = deletingIds.has(c.id);
              if (editingId === c.id) {
                return (
                  <li key={c.id}>
                    <input
                      autoFocus
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") commitRename(c.id);
                        else if (e.key === "Escape") setEditingId(null);
                      }}
                      onBlur={() => setEditingId(null)}
                      className="w-full rounded-lg border border-ink bg-canvas px-2 py-2 text-sm text-ink outline-none"
                    />
                  </li>
                );
              }
              return (
                <li key={c.id}>
                  <div
                    aria-disabled={deleting || undefined}
                    className={`group relative flex items-center rounded-lg transition-colors ${
                      active ? "bg-hairline" : "hover:bg-hairline"
                    } focus-within:bg-hairline ${
                      deleting ? "pointer-events-none opacity-50" : ""
                    }`}
                  >
                    <Link
                      href={`/c/${c.id}`}
                      prefetch={false}
                      title={c.title}
                      onClick={(e) => {
                        // 普通左键：拦截路由导航，改走 pushState 同壳即时换视图（动作不受冷启动影响）。
                        // 保留 cmd/ctrl/shift/alt、中键、新标签语义与无 JS 兜底（仍走 href）。
                        if (
                          e.metaKey ||
                          e.ctrlKey ||
                          e.shiftKey ||
                          e.altKey ||
                          e.button !== 0
                        ) {
                          return;
                        }
                        e.preventDefault();
                        openConversation(c.id);
                        onNavigate?.();
                      }}
                      className={`block min-w-0 flex-1 truncate px-2 py-2 text-left text-sm ${
                        active ? "text-ink" : "text-steel"
                      }`}
                    >
                      {c.title}
                    </Link>
                    {/*
                      操作区。桌面（hover 设备）：绝对定位覆盖右侧，静止态不占位（标题整行、
                      超出省略），hover / 键盘聚焦才淡入并接管指针；tail 渐变遮罩把标题尾部淡出到
                      行底色（按钮可见时行底色恒为 hairline），类 ChatGPT，标题不因 hover 回流。
                      触屏（@media hover:none，无 hover 可依赖）：改回流内常显 + 可点（static/
                      opacity-100/pointer-events-auto），去渐变遮罩（bg-none/pl-1），按钮占位、
                      flex-1 标题自动缩短省略——桌面 base 类保持不变，仅叠加触屏覆盖，桌面零回归。
                    */}
                    <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center gap-1 rounded-r-lg bg-gradient-to-l from-hairline from-70% to-transparent pl-8 pr-1 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:static [@media(hover:none)]:bg-none [@media(hover:none)]:pl-1 [@media(hover:none)]:opacity-100 [@media(hover:none)]:pointer-events-auto">
                      {/*
                        指针命中只落在按钮本身（group-hover 才接管），渐变淡出条与间隙保持
                        pointer-events-none 穿透到底层 <Link>，避免 hover 时点标题尾部落空。
                      */}
                      <button
                        type="button"
                        onClick={() => startRename(c)}
                        aria-label="重命名"
                        className="flex size-7 shrink-0 items-center justify-center rounded-md text-steel transition hover:bg-canvas hover:text-ink group-hover:pointer-events-auto"
                      >
                        <Pencil size={14} />
                      </button>
                      <button
                        type="button"
                        onClick={() => setPendingDelete(c)}
                        aria-label="删除会话"
                        className="flex size-7 shrink-0 items-center justify-center rounded-md text-steel transition hover:bg-canvas hover:text-danger group-hover:pointer-events-auto"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {/*
          列表末尾的哨兵：进入（滚动容器 + 200px 提前量）视口即取下一页，常态零点击。
          空闲时它是一块**按骨架高度预留**的空位（64px = 两行骨架 60px + pt-1），有两个作用：
          一是**不能塌成 0 高**——零面积的 target 在部分实现里 isIntersecting 恒 false，自动加载直接失效；
          二是占位后骨架原地填入、列表不回流，否则已滚到底的用户会被新增高度把加载态挤到折叠线以下。
          加载中才铺骨架条（conventions.md #3：这块有版式可复刻，是列表加载态而非按钮动作态，
          故用 Skeleton 不用 Spinner）；空闲也铺就成了「假加载态」，还让扫光动画常驻空转。
          role=status 是给读屏的：骨架 aria-hidden，没有它 SR 用户读到末尾会以为到底了。
          失败则停掉自动加载，改挂一条手动重试——否则哨兵还在视口里，会一路重试打接口。
        */}
        {items !== null && hasMore && (
          <div
            ref={sentinelRef}
            role="status"
            aria-live="polite"
            data-testid="conversation-list-sentinel"
            className="min-h-16 pt-1"
          >
            {loadMoreFailed ? (
              <button
                type="button"
                onClick={loadMore}
                className="flex w-full items-center rounded-lg px-2 py-2 text-left text-sm text-steel transition-colors hover:bg-hairline hover:text-ink"
              >
                加载失败，点击重试
              </button>
            ) : loadingMore ? (
              <>
                <span className="sr-only">正在加载更多会话</span>
                <Skeleton
                  rows={2}
                  className="px-2 py-2"
                  data-testid="conversation-list-more-skeleton"
                />
              </>
            ) : null}
          </div>
        )}
      </div>

      <ConfirmDialog
        open={!!pendingDelete}
        title="删除会话"
        description={
          pendingDelete
            ? `将删除「${pendingDelete.title}」，此操作不可恢复。`
            : undefined
        }
        confirmLabel="删除"
        danger
        onConfirm={confirmDelete}
        onCancel={() => setPendingDelete(null)}
      />

      <Toast open={toast.open} message={toast.message} onClose={toast.close} />
    </div>
  );
}
