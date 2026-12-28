"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { usePathname, useRouter } from "next/navigation";
import type { ChatMessage } from "@/lib/ai/types";
import { getConversation } from "@/lib/history/conversations";
import { activeIdFromPath } from "./conversation-path";

/**
 * 当前内容区要渲染的会话视图。决定渲染哪条会话、是否处于加载骨架态。
 * status:
 *  - live    渲染 AiInteraction（seed 为其上下文）
 *  - loading 渲染骨架（客户端取数中）
 *  - error   加载失败
 */
export interface ConversationView {
  /**
   * AiInteraction 的 React key。跨「新会话首存」保持稳定——首存只是给会话补了个 id，
   * 不应 remount（会丢掉刚流式生成的回答）；仅在显式切换会话 / 前进后退到别的会话时变化，
   * 借 key 变化触发 remount，重置 useAgent 与翻轮态。
   */
  key: string;
  /** 当前会话 id；null = 新会话空态（首页） */
  id: string | null;
  status: "live" | "loading" | "error";
  /** live 时传给 AiInteraction 的种子 */
  seed?: { id: string; messages: ChatMessage[] };
  error?: string;
}

interface ActiveConversationValue {
  /** 当前视图；null = 尚未由任何 ChatView 初始化（首帧前，消费方用 SSR 种子回退兜底） */
  view: ConversationView | null;
  /**
   * 自有会话的 ChatView 挂载时登记。决定侧栏点选的切换方式：
   * 已挂载（在 / 或 /c/[id] 内容区）→ pushState 同壳即时换视图（零服务端往返，不受冷启动影响）；
   * 未挂载（如停在 /share/[id]）→ 真实路由导航到 /c/[id]。
   */
  setSurfaceActive: (active: boolean) => void;
  /** 自有会话 ChatView 挂载时用 SSR 种子初始化视图（新会话传 undefined）。硬加载/刷新直出不闪。 */
  initView: (seed: { id: string; messages: ChatMessage[] } | undefined) => void;
  /** 侧栏点选会话：同壳即时换视图（pushState + 骨架 + 客户端取数），跨壳则真实导航。 */
  openConversation: (id: string) => void;
  /**
   * 新聊天：在自有会话内容面（/ 或 /c/[id]）时回首页并把视图重置为空态（全新 key，强制 remount 清屏），
   * 纯客户端零服务端往返（不像 router.push("/") 会触发动态 layout 重渲 + 鉴权往返）。
   * 只有「纯空白新对话」（无内容：无问答轮次、当前轮 idle）才 no-op——保住输入框里没发出的草稿；
   * 只要有内容（流式中 / 已生成未落库 / 落库失败 / 有历史轮次）就一律即时重置，绝不被打断。
   * 不在内容面（如停在分享页）则回退真实导航 router.push("/")。
   */
  newConversation: () => void;
  /**
   * 新会话首存：URL 升级为 /c/{id} 并把视图 id 对齐，但 key 不变（不重挂、不丢刚生成的回答）。
   * originKey = 发起本次存档的 AiInteraction 实例挂载时的 view.key；仅当它仍是当前视图时才对齐，
   * 避免「切走后旧实例迟到的存档」劫持新空视图。
   */
  attachSavedId: (id: string, originKey: string) => void;
  /**
   * 每轮落库成功后回写内存缓存。缓存只在 load/initView 时写入的话，
   * 已有会话续问后切走再切回会命中「过期缓存」，刚生成的一轮从 UI 消失（库里有，刷新才回来）。
   */
  updateCache: (id: string, messages: ChatMessage[]) => void;
  /**
   * 登记「切换前收尾」钩子（AiInteraction 流式期间登记 stop，结束/卸载时传 null）。
   * 切会话/新聊天/前进后退换视图前先调用：自动停止在途回答并保留半截答案，
   * 与手动停止语义一致，不再静默丢弃。
   */
  setBeforeSwitch: (fn: (() => void) | null) => void;
  /**
   * 登记「当前是否有内容」取值器（AiInteraction 挂载时登记，卸载时传 null）。
   * newConversation 据此判定当前是不是「纯空白新对话」：无内容才 no-op（保草稿），有内容一律即时重置。
   */
  setHasContent: (fn: (() => boolean) | null) => void;
}

const Ctx = createContext<ActiveConversationValue | null>(null);

/** 当前路径是否为「自有会话内容面」（首页空态或某条会话）。/share、/login 等不算。 */
function onConversationSurface(pathname: string | null): boolean {
  return pathname === "/" || (pathname?.startsWith("/c/") ?? false);
}

/**
 * 会话切换的客户端真相源。把「切换动作」（URL + 高亮 + 骨架）做成纯客户端、零服务端往返，
 * 与冷启动解耦；数据由 getConversation 客户端取，慢加载由骨架兜底。
 * 挂在持久外壳（MainShell）内，跨 / 与 /c/[id] 不重挂。
 */
export function ActiveConversationProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [view, setView] = useState<ConversationView | null>(null);
  // 同步镜像：pushState/replaceState 后，pathname 副作用需立刻读到最新 id 以判定是否自发导航。
  const viewRef = useRef<ConversationView | null>(null);
  // 已加载会话的内存缓存：切回看过的会话秒开，不再取数。
  const cacheRef = useRef<Map<string, ChatMessage[]>>(new Map());
  // 自增序号：切走后丢弃在途取数结果，避免旧请求覆盖新视图。
  const loadSeqRef = useRef(0);
  // 新会话空态的 key 计数：每次「新聊天」重置都发一个全新 key，强制 AiInteraction remount 清掉
  // 上一条会话的问答（见 newConversation 注释——固定 "new" 会与 attachSavedId 保留的 key 相撞而不重挂）。
  const newSeqRef = useRef(0);
  const surfaceRef = useRef(false);
  // 流式期间由 AiInteraction 登记的「切换前收尾」（stop）；无流式时为 null
  const beforeSwitchRef = useRef<(() => void) | null>(null);
  // 当前挂载的 AiInteraction「是否有内容」取值器（无挂载/纯空白新对话时为 null 或返回 false）。
  // 决定「新聊天」在空态是否 no-op：有内容（含流式中/已生成未落库/落库失败）一律即时重置、不被打断。
  const hasContentRef = useRef<(() => boolean) | null>(null);

  const commit = useCallback((next: ConversationView) => {
    viewRef.current = next;
    setView(next);
  }, []);

  const load = useCallback(
    (id: string) => {
      const seq = ++loadSeqRef.current;
      getConversation(id)
        .then((conv) => {
          if (seq !== loadSeqRef.current) return; // 已切走，丢弃
          if (!conv) {
            commit({ key: id, id, status: "error", error: "会话不存在或无权访问" });
            return;
          }
          cacheRef.current.set(id, conv.messages);
          commit({ key: id, id, status: "live", seed: { id, messages: conv.messages } });
        })
        .catch((e) => {
          if (seq !== loadSeqRef.current) return;
          commit({
            key: id,
            id,
            status: "error",
            error: e instanceof Error ? e.message : "加载失败",
          });
        });
    },
    [commit],
  );

  // 切到某条会话：命中缓存即时 live，否则先骨架再客户端取数。
  const showConversation = useCallback(
    (id: string) => {
      const cached = cacheRef.current.get(id);
      if (cached) {
        loadSeqRef.current++; // 取消在途取数
        commit({ key: id, id, status: "live", seed: { id, messages: cached } });
      } else {
        commit({ key: id, id, status: "loading" });
        load(id);
      }
    },
    [commit, load],
  );

  const initView = useCallback(
    (seed: { id: string; messages: ChatMessage[] } | undefined) => {
      loadSeqRef.current++; // 取消在途取数
      if (seed) {
        cacheRef.current.set(seed.id, seed.messages);
        commit({ key: seed.id, id: seed.id, status: "live", seed });
      } else {
        commit({ key: "new", id: null, status: "live" });
      }
    },
    [commit],
  );

  // 切换前收尾：在途流式回答先自动停止并保留半截答案（AiInteraction 登记的 stop）。
  // stop 触发的落库链路全走 ref/闭包，随后的 remount 不影响持久化与缓存回写。
  const finishBeforeSwitch = useCallback(() => {
    beforeSwitchRef.current?.();
    beforeSwitchRef.current = null;
  }, []);

  const openConversation = useCallback(
    (id: string) => {
      const cur = viewRef.current;
      // 已在该会话且非错误态：无需重复打开
      if (cur && cur.id === id && cur.status !== "error") return;
      finishBeforeSwitch();
      // 不在自有会话内容面（如停在分享页）：走真实导航，由目标页 SSR 直出
      if (!surfaceRef.current) {
        router.push(`/c/${id}`);
        return;
      }
      window.history.pushState(null, "", `/c/${id}`);
      showConversation(id);
    },
    [router, showConversation, finishBeforeSwitch],
  );

  const newConversation = useCallback(() => {
    const cur = viewRef.current;
    // 只有「纯空白新对话」才 no-op（无内容：无问答轮次且当前轮 idle）——避免多押历史、并保住输入框里
    // 没发出的草稿。只要有内容（流式中 / 已生成未落库 / 落库失败 / 有历史轮次）就一律立即重置：
    // 用户点「新聊天」= 明确指令，任何时候都即时生效、不被任何在途操作打断。
    const pristine =
      cur?.id === null &&
      cur.status !== "error" &&
      !(hasContentRef.current?.() ?? false);
    if (pristine) return;
    finishBeforeSwitch();
    // 不在自有会话内容面（如停在分享页）：走真实导航，由首页 SSR 直出
    if (!surfaceRef.current) {
      router.push("/");
      return;
    }
    // 同壳即时：回首页 + 立即重置为空态视图（手动 commit 保证同帧生效，不押在 URL 同步副作用上）。
    // 已在首页则不再 pushState——避免在空态/未落库态反复点押入重复的 / 历史项（替代原 no-op guard 的作用）。
    if (window.location.pathname !== "/") {
      window.history.pushState(null, "", "/");
    }
    // 重置用「全新 key」强制 AiInteraction remount 清屏：attachSavedId 首存刻意保留 key 不重挂（否则丢掉
    // 刚生成的回答），若复用固定 "new" 会 key 撞上不 remount、旧问答残留（即「点新聊天不跳转」）。
    loadSeqRef.current++; // 取消在途取数（与 initView 一致）
    commit({ key: `new-${++newSeqRef.current}`, id: null, status: "live" });
  }, [router, commit, finishBeforeSwitch]);

  const attachSavedId = useCallback((id: string, originKey: string) => {
    const cur = viewRef.current;
    // 仅把「新会话」视图对齐到落库 id：保持 key 不变（不重挂），seed 仍交给已挂载的 AiInteraction 活态。
    // key 比对：originKey 是发起本次存档的实例挂载时的 view.key；若当前视图 key 已变（用户已切走/新聊天），
    // 说明这是旧实例迟到的存档（如首答流式中点新聊天触发的停流落库），不得劫持新空视图的 id 与 URL。
    if (!cur || cur.id !== null || cur.key !== originKey) return;
    const next: ConversationView = { ...cur, id };
    viewRef.current = next;
    setView(next);
    if (typeof window !== "undefined" && window.location.pathname !== `/c/${id}`) {
      window.history.replaceState(null, "", `/c/${id}`);
    }
  }, []);

  const setSurfaceActive = useCallback((active: boolean) => {
    surfaceRef.current = active;
  }, []);

  const updateCache = useCallback((id: string, messages: ChatMessage[]) => {
    cacheRef.current.set(id, messages);
  }, []);

  const setBeforeSwitch = useCallback((fn: (() => void) | null) => {
    beforeSwitchRef.current = fn;
  }, []);

  const setHasContent = useCallback((fn: (() => boolean) | null) => {
    hasContentRef.current = fn;
  }, []);

  // 外部 URL 变化（浏览器前进/后退、router.push）同步视图。
  // 自发的 push/replaceState 因 viewRef.id 已与 URL 对齐而被跳过，故不会触发多余的 remount/取数。
  // 本副作用在 Provider（父）层，晚于子 ChatView 的 initView 副作用执行——
  // 故真实导航进入 /c/[id] 时 viewRef 已被 SSR 种子对齐，这里直接跳过，不会重复取数。
  useEffect(() => {
    if (!onConversationSurface(pathname)) return;
    const cur = viewRef.current;
    if (!cur) return; // 尚未 initView
    const urlId = activeIdFromPath(pathname);
    if (urlId === cur.id) return; // 已同步（含自发导航）
    // 浏览器前进/后退改变 URL（外部系统）→ 同步视图：回首页空态复用 initView(undefined)，
    // 切到别的会话走 showConversation（命中缓存即时，否则取数）。这正是 set-state-in-effect
    // 规则认可的「订阅外部系统并在其变化时 setState」场景，故按需禁用该规则。
    // 浏览器前进/后退切走：同样先收尾在途回答（保留半截答案）
    finishBeforeSwitch();
    if (urlId === null) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      initView(undefined);
    } else {
      showConversation(urlId);
    }
  }, [pathname, initView, showConversation, finishBeforeSwitch]);

  const value = useMemo<ActiveConversationValue>(
    () => ({
      view,
      setSurfaceActive,
      initView,
      openConversation,
      newConversation,
      attachSavedId,
      updateCache,
      setBeforeSwitch,
      setHasContent,
    }),
    [
      view,
      setSurfaceActive,
      initView,
      openConversation,
      newConversation,
      attachSavedId,
      updateCache,
      setBeforeSwitch,
      setHasContent,
    ],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useActiveConversation(): ActiveConversationValue {
  const ctx = useContext(Ctx);
  if (!ctx) {
    throw new Error("useActiveConversation 必须在 ActiveConversationProvider 内使用");
  }
  return ctx;
}
