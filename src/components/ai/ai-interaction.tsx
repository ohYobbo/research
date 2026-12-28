"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion } from "motion/react";
import type { AiClient, ChatMessage, MessageAttachment } from "@/lib/ai/types";
import { createApiClient } from "@/lib/ai/api-client";
import { useAgent } from "@/lib/ai/use-agent";
import { upsertConversation } from "@/lib/history/conversations";
import {
  bindDocument,
  deleteDocument,
  uploadDocument,
} from "@/lib/documents/client";
import { pairUp } from "@/lib/ai/turns";
import {
  useConversationMeta,
  type SharedTurnDraft,
} from "@/components/layout/conversation-meta-context";
import { Toast, useToast } from "@/components/ui/toast";
import { PromptInput, type AttachmentItem } from "./prompt-input";
import { QuestionHeader } from "./question-header";
import { ThinkingPanel } from "./thinking-panel";
import { AnswerBlock } from "./answer-block";
import { TurnPager } from "./turn-pager";

export interface AiInteractionProps {
  client?: AiClient;
  /** 载入存档会话：种子上下文，恢复态显示其最后答案并可续问 */
  seed?: { id: string; messages: ChatMessage[] };
  /** 某轮会话保存成功后回调（返回会话 id），供上层刷新列表/高亮 */
  /** 每轮落库成功后回调：id + 本轮完成后的完整消息（供上层回写会话缓存等） */
  onSaved?: (id: string, messages: ChatMessage[]) => void;
  /**
   * fork 模式（查看他人分享的会话并续问）：以 seed 为上下文，但首存走 insert
   * 而非 update——把对话复制成访问者自己的新会话，而不是改原 owner 的会话。
   */
  fork?: boolean;
  /**
   * 未登录访问者（仅分享页）：提交提问、上传附件等「主动调接口」的操作改为跳登录，不真正发请求。
   */
  anon?: boolean;
  /**
   * 流式期间向上层登记「切换前收尾」钩子（传 null 表示注销）。
   * 上层（会话切换 provider）在切会话/新聊天前调用它自动停止并保留半截答案，
   * 与手动停止语义一致，不再静默丢弃在途回答。
   */
  onRegisterBeforeSwitch?: (fn: (() => void) | null) => void;
  /**
   * 向上层登记「当前是否有内容」取值器（传 null 注销）。上层「新聊天」据此判断当前是不是纯空白新对话：
   * 无内容才 no-op（保住输入草稿），有内容（流式中/已生成未落库/落库失败/有历史轮次）一律即时重置。
   */
  onRegisterHasContent?: (fn: (() => boolean) | null) => void;
}

export function AiInteraction({
  client,
  seed,
  onSaved,
  fork = false,
  anon = false,
  onRegisterBeforeSwitch,
  onRegisterHasContent,
}: AiInteractionProps) {
  const router = useRouter();
  const { setMeta } = useConversationMeta();
  const aiClient = useMemo(() => client ?? createApiClient(), [client]);
  const toast = useToast();

  // 当前会话 id（首次 insert 后回填）与标题（首问），随组件 remount 自然重置。
  // fork 模式不绑定 seed.id（那是别人的会话），起始为 null，首存即 insert 自己的副本。
  const conversationIdRef = useRef<string | null>(fork ? null : (seed?.id ?? null));
  // 是否已持久化：已载入的自有会话为 true；新会话 / fork 首存前为 false。
  // 单独追踪而非看 conversationIdRef——附件会提前给新会话生成 draft id，但仍未落库。
  const persistedRef = useRef<boolean>(!fork && seed?.id != null);
  // 已落库会话 id 的响应式镜像：新会话首存后由 handleTurnComplete 升级为真实 id，驱动顶栏
  // 分享/导出按钮出现。conversationIdRef 是 ref，首存刻意不 remount（保住刚生成的回答），
  // 故若 ownedId 只读挂载时的 seed.id，新会话的按钮要刷新才现（本会话修复点）。
  const [persistedId, setPersistedId] = useState<string | null>(
    fork ? null : (seed?.id ?? null),
  );
  const titleRef = useRef<string | null>(
    seed?.messages.find((m) => m.role === "user")?.content ?? null,
  );
  // 乐观锁基线：上次 upsert 返回的 updated_at。载入存档后的首存为 null（数据层先读再写）。
  const baseUpdatedAtRef = useRef<string | null>(null);

  // 全量历史（响应式）：供「逐轮回看」分页。每轮完成时由 onTurnComplete 回传完整数组。
  const [history, setHistory] = useState<ChatMessage[]>(seed?.messages ?? []);
  const historyRef = useRef<ChatMessage[]>(seed?.messages ?? []);
  useEffect(() => {
    historyRef.current = history;
  }, [history]);

  // 输入框「待发」附件（上传后、发送前停留在输入框）。发送即清空并落到该问题气泡。
  // ref 镜像供发问时同步读取（getPendingAttachments / getAttachedDocIds 在 send 同步段读取）。
  const [attachments, setAttachments] = useState<AttachmentItem[]>([]);
  const attachmentsRef = useRef<AttachmentItem[]>([]);
  const tempIdRef = useRef(0);
  useEffect(() => {
    attachmentsRef.current = attachments;
  }, [attachments]);

  // 当前直播轮（流式中/最新轮）问题气泡上的附件。重载会话时取末轮 user 消息的附件。
  const lastSeedAtts =
    [...(seed?.messages ?? [])].reverse().find((m) => m.role === "user")
      ?.attachments ?? [];
  const [liveAttachments, setLiveAttachments] =
    useState<MessageAttachment[]>(lastSeedAtts);
  const liveAttachmentsRef = useRef<MessageAttachment[]>(lastSeedAtts);
  useEffect(() => {
    liveAttachmentsRef.current = liveAttachments;
  }, [liveAttachments]);

  const handleTurnComplete = useCallback(
    async (messages: ChatMessage[]) => {
      setHistory(messages);
      if (!titleRef.current) {
        titleRef.current =
          messages.find((m) => m.role === "user")?.content ?? "新会话";
      }
      try {
        const saved = await upsertConversation({
          conversationId: conversationIdRef.current,
          isNew: !persistedRef.current,
          title: titleRef.current,
          messages,
          // 乐观锁基线：载入存档后的首存无基线（数据层自动先读再条件写）
          baseUpdatedAt: baseUpdatedAtRef.current ?? undefined,
        });
        conversationIdRef.current = saved.id;
        baseUpdatedAtRef.current = saved.updatedAt;
        persistedRef.current = true;
        // 响应式回写：新会话首存拿到真实 id 后驱动 ownedId 更新，顶栏分享/导出按钮即时出现，无需刷新。
        setPersistedId(saved.id);
        // 用实际落库的 messages（冲突合并后可能含并发端的轮次）同步回看历史与上层缓存
        setHistory(saved.messages);
        onSaved?.(saved.id, saved.messages);
      } catch (e) {
        // 历史保存失败不应打断对话：回答已在屏上，但要让用户知道本轮未持久化
        console.error("保存历史会话失败", e);
        toast.show("回答已生成，但保存失败——刷新或关闭页面将丢失本轮");
      }
    },
    [onSaved, toast.show],
  );

  // 新会话首次附文件时，客户端预生成 conversation id：附件即归属该会话（绝不落入全局库），
  // 首轮 upsertConversation 用同一 id 建会话。已有会话直接返回其 id。
  const ensureConversationId = useCallback((): string => {
    if (!conversationIdRef.current) {
      conversationIdRef.current = crypto.randomUUID();
    }
    return conversationIdRef.current;
  }, []);

  const handleAttach = useCallback(
    async (file: File) => {
      // 未登录访问者：上传会调接口，改为引导登录
      if (anon) {
        router.push("/login");
        return;
      }
      const tempId = `temp-${tempIdRef.current++}`;
      setAttachments((prev) => [
        ...prev,
        { id: tempId, name: file.name, status: "uploading" },
      ]);
      const conversationId = ensureConversationId();
      try {
        const doc = await uploadDocument(file, { conversationId });
        setAttachments((prev) =>
          prev.map((a) =>
            a.id === tempId
              ? { id: doc.id, name: doc.title || file.name, status: "ready" }
              : a,
          ),
        );
      } catch (e) {
        const msg = e instanceof Error ? e.message : "上传失败";
        setAttachments((prev) =>
          prev.map((a) =>
            a.id === tempId ? { ...a, status: "error", error: msg } : a,
          ),
        );
      }
    },
    [ensureConversationId, anon, router],
  );

  const handleRemoveAttachment = useCallback(async (id: string) => {
    const item = attachmentsRef.current.find((a) => a.id === id);
    setAttachments((prev) => prev.filter((a) => a.id !== id));
    // 已就绪（id 为真实 docId）需删库连带其切片与原文件；上传中/失败的无需
    if (item?.status === "ready") {
      try {
        await deleteDocument(id);
      } catch {
        // 删库失败：附件已从 UI 移除，忽略（库里残留可在文档库面板再删）
      }
    }
  }, []);

  // 把就绪附件升格进全局文档库：清空 conversation_id，并从本会话附件移除（已进库，长期可检索）
  const handleSaveToLibrary = useCallback(async (id: string) => {
    try {
      await bindDocument(id, null);
      setAttachments((prev) => prev.filter((a) => a.id !== id));
    } catch {
      // 升格失败：保留在附件区，用户可重试
    }
  }, []);

  const {
    status,
    question,
    thinking,
    answer,
    elapsedMs,
    error,
    skills,
    sources,
    send,
    stop,
  } = useAgent(aiClient, {
      initialMessages: seed?.messages,
      onTurnComplete: handleTurnComplete,
      // 发问时带上本会话全部附件的 docId（历史各轮已发 ∪ 当前直播轮 ∪ 待发就绪），
      // 供后端做会话级检索（全局库 ∪ 这些附件）。附件已落到消息上，故聚合历史。
      getAttachedDocIds: useCallback(() => {
        const ids = new Set<string>();
        for (const m of historyRef.current) {
          if (m.role === "user" && m.attachments) {
            for (const a of m.attachments) ids.add(a.id);
          }
        }
        for (const a of liveAttachmentsRef.current) ids.add(a.id);
        for (const a of attachmentsRef.current) {
          if (a.status === "ready") ids.add(a.id);
        }
        return [...ids];
      }, []),
      // 发问时把待发就绪附件落到本轮 user 消息上（随会话持久化、气泡回显）
      getPendingAttachments: useCallback(
        () =>
          attachmentsRef.current
            .filter((a) => a.status === "ready")
            .map((a) => ({ id: a.id, name: a.name })),
        [],
      ),
    });
  const [userExpanded, setUserExpanded] = useState(false);

  // 轮列表与索引。流式中的新轮尚未写入 history，单独算作末轮（liveIndex）。
  const turns = useMemo(() => pairUp(history), [history]);
  const streaming = status === "thinking" || status === "answering";

  // 流式期间登记「切换前收尾」= stop：切走前自动停止并走 stopped 落库保留半截答案。
  // 落库链路（persistTurn → handleTurnComplete → upsert → onSaved）全走 ref/闭包，
  // 组件随切换 remount 也能完成持久化与缓存回写。
  useEffect(() => {
    if (!onRegisterBeforeSwitch) return;
    onRegisterBeforeSwitch(streaming ? stop : null);
    return () => onRegisterBeforeSwitch(null);
  }, [streaming, stop, onRegisterBeforeSwitch]);
  const liveIndex = streaming ? turns.length : turns.length - 1;
  const count = liveIndex + 1;

  const [currentIndex, setCurrentIndex] = useState(() =>
    Math.max(0, pairUp(seed?.messages ?? []).length - 1),
  );
  // 渲染与翻轮都按 liveIndex 夹取（见下方 TurnPager 的 index/onPrev/onNext）；
  // 本会话 history 只增不减，currentIndex 不会越过 liveIndex，无需额外纠偏。

  const isIdle = status === "idle" && turns.length === 0;

  // 向上层登记「是否有内容」= 非空态（有历史轮次或当前轮非 idle：提问/思考/回答/完成/停止/错误）。
  // 用 ref 镜像最新值，供上层「新聊天」点击时同步读取——有内容一律即时重置、无内容才 no-op 保草稿。
  const hasContentRef = useRef(!isIdle);
  useEffect(() => {
    hasContentRef.current = !isIdle;
  }, [isIdle]);
  useEffect(() => {
    if (!onRegisterHasContent) return;
    onRegisterHasContent(() => hasContentRef.current);
    return () => onRegisterHasContent(null);
  }, [onRegisterHasContent]);
  const onLiveTurn = currentIndex >= liveIndex;

  // 仅自有会话（非 fork）能登记分享 meta；分享视图为 null。新会话首存后 persistedId 升级为真实 id，
  // 顶栏分享/导出按钮随之出现（不再依赖刷新拿 SSR seed）。
  const ownedId = fork ? null : persistedId;
  // 当前查看轮（供顶栏「分享当前轮」）：直播轮仅在本轮完成后可分享；历史轮取该轮 问/答。
  const shareTurn = useMemo<SharedTurnDraft | null>(() => {
    if (onLiveTurn) {
      // done 或用户停止（stopped）且已有半截答案的轮，才允许分享
      if ((status !== "done" && status !== "stopped") || !question || !answer)
        return null;
      return {
        question,
        answer,
        ...(sources.length > 0 ? { sources } : {}),
        ...(liveAttachments.length > 0 ? { attachments: liveAttachments } : {}),
      };
    }
    const t = turns[currentIndex];
    if (!t || !t.answer) return null;
    return {
      question: t.question,
      answer: t.answer,
      ...(t.sources ? { sources: t.sources } : {}),
      ...(t.attachments ? { attachments: t.attachments } : {}),
    };
  }, [
    onLiveTurn,
    status,
    question,
    answer,
    sources,
    liveAttachments,
    turns,
    currentIndex,
  ]);

  // 把「会话 id + 当前查看轮」登记给顶栏分享按钮；不满足条件（fork/新会话/直播未完成）登记 null。
  useEffect(() => {
    if (ownedId && shareTurn) setMeta({ id: ownedId, turn: shareTurn });
    else setMeta(null);
    return () => setMeta(null);
  }, [ownedId, shareTurn, setMeta]);

  // 末轮（实时/最新）才有思考面板与流式；历史轮只回显 问 + 答
  const showThinking =
    onLiveTurn && status !== "idle" && (thinking.length > 0 || skills.length > 0);
  const collapsed =
    (status === "answering" || status === "done" || status === "stopped") &&
    !userExpanded;

  // useCallback：PromptInput 已 memo，onSubmit 引用稳定才不会击穿 memo（流式每 token 重渲染时）
  const handleSubmit = useCallback(
    (prompt: string) => {
      // 未登录访问者：续问会调 /api/chat，改为引导登录
      if (anon) {
        router.push("/login");
        return;
      }
      setUserExpanded(false);
      setCurrentIndex(turns.length); // 发问即跳到即将生成的最新轮
      // 待发就绪附件落到本轮问题气泡：先快照给 liveAttachments；
      // send 同步段读取 pending（此刻仍在）后，再清空输入框。
      const sent = attachmentsRef.current
        .filter((a) => a.status === "ready")
        .map((a) => ({ id: a.id, name: a.name }));
      setLiveAttachments(sent);
      void send(prompt);
      setAttachments([]);
    },
    [anon, router, send, turns.length],
  );

  // 同理：ThinkingPanel 已 memo，onToggle 需引用稳定
  const handleToggleThinking = useCallback(() => {
    setUserExpanded((v) => !v);
  }, []);

  let turnContent: React.ReactNode;
  if (onLiveTurn) {
    turnContent = (
      <>
        {question.length > 0 && (
          <QuestionHeader text={question} attachments={liveAttachments} />
        )}
        {showThinking && (
          <ThinkingPanel
            text={thinking}
            collapsed={collapsed}
            elapsedMs={elapsedMs}
            streaming={status === "thinking"}
            skills={skills}
            onToggle={handleToggleThinking}
          />
        )}
        {answer.length > 0 && (
          <AnswerBlock
            text={answer}
            streaming={status === "answering"}
            sources={sources}
          />
        )}
        {status === "error" && (
          <p className="text-sm text-danger">出错了：{error}</p>
        )}
        {status === "stopped" && (
          <p className="text-xs text-steel">已停止生成</p>
        )}
      </>
    );
  } else {
    const t = turns[currentIndex];
    turnContent = (
      <>
        {t?.question && (
          <QuestionHeader text={t.question} attachments={t.attachments} />
        )}
        {t?.answer && (
          <AnswerBlock text={t.answer} streaming={false} sources={t.sources} />
        )}
        {t?.stopped && <p className="text-xs text-steel">已停止生成</p>}
      </>
    );
  }

  return (
    <div className="flex min-h-0 w-full flex-1 flex-col">
      <AnimatePresence initial={false}>
        {isIdle && (
          <motion.div
            key="hero"
            data-testid="hero"
            exit={{ opacity: 0, y: -16 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
            className="mx-auto w-full max-w-3xl px-6 pt-[18vh] pb-8 text-center"
          >
            <h1 className="text-5xl font-semibold tracking-tight text-ink sm:text-6xl md:text-7xl">
              有什么可以帮你？
            </h1>
            <p className="mt-4 text-lg text-steel">输入问题，看 AI 如何思考并作答。</p>
          </motion.div>
        )}
      </AnimatePresence>

      {isIdle ? (
        // 新会话空态：无滚动内容，输入框居中其下单独渲染
        <div className="mx-auto w-full max-w-3xl px-6 pt-2">
          <PromptInput
            onSubmit={handleSubmit}
            disabled={streaming}
            streaming={streaming}
            onStop={stop}
            attachments={attachments}
            onAttach={handleAttach}
            onRemoveAttachment={handleRemoveAttachment}
            onSaveToLibrary={handleSaveToLibrary}
          />
        </div>
      ) : (
        // 会话态：输入框作为 TurnPager 顶部 sticky 头部，下方答案滚动时被玻璃折射
        <TurnPager
          index={Math.min(currentIndex, liveIndex)}
          count={count}
          canPage={!streaming}
          onPrev={() => setCurrentIndex((i) => Math.max(0, i - 1))}
          onNext={() => setCurrentIndex((i) => Math.min(liveIndex, i + 1))}
          header={
            <PromptInput
              onSubmit={handleSubmit}
              disabled={streaming}
              streaming={streaming}
              onStop={stop}
              placeholder="继续输入修改意见……"
              attachments={attachments}
              onAttach={handleAttach}
              onRemoveAttachment={handleRemoveAttachment}
              onSaveToLibrary={handleSaveToLibrary}
            />
          }
        >
          <div className="mx-auto flex w-full max-w-3xl flex-col items-start gap-4 px-6 py-8">
            {turnContent}
          </div>
        </TurnPager>
      )}

      <Toast open={toast.open} message={toast.message} onClose={toast.close} />
    </div>
  );
}
