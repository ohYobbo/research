"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type {
  AiClient,
  ChatMessage,
  MessageAttachment,
  SourceRef,
} from "./types";
import type { SkillState } from "@/lib/skills/types";

export type AiStatus =
  | "idle"
  | "thinking"
  | "answering"
  | "done"
  | "stopped"
  | "error";

export interface AgentState {
  status: AiStatus;
  /** 当前轮（或载入历史会话的最后一轮）用户提问，供内容区回显 */
  question: string;
  /** 全部思考文本（跨轮连续累积） */
  thinking: string;
  answer: string;
  elapsedMs: number;
  error: string | null;
  skills: SkillState[];
  /** 当前轮（或载入历史会话的最后一轮）引用来源，供来源卡与正文 [n] 引用 */
  sources: SourceRef[];
  send: (input: string) => Promise<void>;
  /** 主动停止当前回答：中止在途请求，保留已生成的半截答案入库并置终态 stopped */
  stop: () => void;
  reset: () => void;
}

export interface UseAgentOptions {
  /** 种子历史：用于从存档会话恢复（初始化 messagesRef、answer、status） */
  initialMessages?: ChatMessage[];
  /** 每轮成功完成后回调完整 user/assistant 历史（用于持久化） */
  onTurnComplete?: (messages: ChatMessage[]) => void;
  /** 发起请求时读取本会话附件 docId（输入框「+」上传），随请求带给后端做会话级检索 */
  getAttachedDocIds?: () => string[];
  /** 发起请求时读取「待发附件」，落到本轮 user 消息上（随会话持久化，气泡回显） */
  getPendingAttachments?: () => MessageAttachment[];
}

export function useAgent(
  client: AiClient,
  options: UseAgentOptions = {},
): AgentState {
  const seed = options.initialMessages ?? [];
  const seedAssistant = [...seed].reverse().find((m) => m.role === "assistant");
  const seedAnswer = seedAssistant?.content ?? "";
  const seedSources = seedAssistant?.sources ?? [];
  const seedQuestion =
    [...seed].reverse().find((m) => m.role === "user")?.content ?? "";

  const [status, setStatus] = useState<AiStatus>(
    // 恢复存档会话时，末轮若为用户停止的半截答案，直接进 stopped 态以回显标记
    seed.length > 0 ? (seedAssistant?.stopped ? "stopped" : "done") : "idle",
  );
  const [question, setQuestion] = useState(seedQuestion);
  const [thinking, setThinking] = useState("");
  const [answer, setAnswer] = useState(seedAnswer);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [skills, setSkills] = useState<SkillState[]>([]);
  const [sources, setSources] = useState<SourceRef[]>(seedSources);
  const messagesRef = useRef<ChatMessage[]>(seed);
  const runningRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  // 标记本次 abort 是否为用户主动停止（区别于卸载 / reset 的静默中止）
  const stopRef = useRef(false);
  // 用 ref 持有最新回调，避免把它放进 send 的依赖里；ref 在 effect 里更新，不在渲染期写
  const onTurnCompleteRef = useRef(options.onTurnComplete);
  const getAttachedDocIdsRef = useRef(options.getAttachedDocIds);
  const getPendingAttachmentsRef = useRef(options.getPendingAttachments);
  useEffect(() => {
    onTurnCompleteRef.current = options.onTurnComplete;
    getAttachedDocIdsRef.current = options.getAttachedDocIds;
    getPendingAttachmentsRef.current = options.getPendingAttachments;
  });

  // 卸载时中止在途请求：否则流式回调会在组件/测试环境拆除后再 setState（AbortError 被静默吞掉）
  useEffect(() => () => abortRef.current?.abort(), []);

  const reset = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    runningRef.current = false;
    messagesRef.current = [];
    setStatus("idle");
    setQuestion("");
    setThinking("");
    setAnswer("");
    setElapsedMs(0);
    setError(null);
    setSkills([]);
    setSources([]);
  }, []);

  // 用户主动停止：仅在运行中生效。置 stopRef 后 abort 在途请求，
  // 半截答案的落库与 stopped 终态在 send 的 catch(AbortError) 分支里同步完成。
  const stop = useCallback(() => {
    if (!runningRef.current) return;
    stopRef.current = true;
    abortRef.current?.abort();
  }, []);

  const send = useCallback(
    async (input: string) => {
      if (runningRef.current) return;
      const text = input.trim();
      if (!text) return;
      runningRef.current = true;

      const controller = new AbortController();
      abortRef.current = controller;
      // 本次运行是否仍是当前运行（未被 reset 或新的 send 取代）
      const isCurrent = () => abortRef.current === controller;

      // 本轮发送的完整消息（历史 + 新 user 消息）。
      // 成功完成前不写回 messagesRef，避免出错/取消时残留孤立 user 消息。
      const pendingAttachments = getPendingAttachmentsRef.current?.() ?? [];
      const outgoing: ChatMessage[] = [
        ...messagesRef.current,
        {
          role: "user",
          content: text,
          ...(pendingAttachments.length > 0
            ? { attachments: pendingAttachments }
            : {}),
        },
      ];

      setQuestion(text);
      setThinking("");
      setAnswer("");
      setError(null);
      setElapsedMs(0);
      setSkills([]);
      setSources([]);
      setStatus("thinking");

      const start = Date.now();
      let elapsedCaptured = false;
      // answer 单串累积；工具轮流出的草稿/过渡语由 answer_retract 整段清掉，
      // 终稿只含最后一轮正文（「一次回答只留唯一终稿」的前端半边）。
      let acc = "";
      // 最近一次被撤回的草稿：仅作兜底。模型若违约把终稿写在工具轮又不再重发，
      // 用户会一无所获，此时把草稿放回来（见 done 分支）比留白强。
      let retracted = "";
      let doneOk = false;
      let sawError = false;
      // 本轮累积的引用来源（后端 cumulative 下发，整体替换）；setState 异步，
      // 故另用局部变量在完成时同步附到 assistant 消息。
      let sourcesAcc: SourceRef[] = [];

      const attachedDocIds = getAttachedDocIdsRef.current?.() ?? [];

      // 把本轮 user + assistant（半截或完整）一起写入历史并持久化。
      // 用户停止（stopped）与正常完成（done）复用同一落库路径，
      // 故续问 / 翻页 / 刷新后的表现完全一致。
      const persistTurn = (opts?: { stopped?: boolean }) => {
        messagesRef.current = [
          ...outgoing,
          {
            role: "assistant",
            content: acc,
            // 仅本轮有联网来源时才附带，避免无来源消息多出空字段（持久化更干净）
            ...(sourcesAcc.length > 0 ? { sources: sourcesAcc } : {}),
            // 用户主动停止的半截答案：打标随会话持久化，供历史轮回显「已停止生成」
            ...(opts?.stopped ? { stopped: true } : {}),
          },
        ];
        onTurnCompleteRef.current?.(messagesRef.current);
      };

      try {
        for await (const ev of client.streamChat(
          outgoing,
          { attachedDocIds },
          controller.signal,
        )) {
          if (!isCurrent()) break; // 已被 reset 或新的 send 取代，停止更新
          if (ev.type === "thinking") {
            setThinking((prev) => prev + ev.delta);
          } else if (ev.type === "answer") {
            if (!elapsedCaptured) {
              setElapsedMs(Date.now() - start);
              setStatus("answering");
              elapsedCaptured = true;
            }
            acc += ev.delta;
            setAnswer(acc);
          } else if (ev.type === "answer_retract") {
            // 本轮正文是草稿/过渡语：整段丢弃（不显示、不入库），回到「思考中」——
            // 计时随之重来，「已思考 Xs」最终对齐的是终稿而不是草稿。
            if (acc.trim().length > 0) {
              retracted = acc;
              acc = "";
              setAnswer("");
              elapsedCaptured = false;
              setStatus("thinking");
            }
          } else if (ev.type === "skill") {
            // 仅本轮的 skill / reference 加载状态：loading 追加；同名后续状态原地更新
            const name = ev.name;
            const status = ev.status;
            const errMsg = ev.error;
            const kind = ev.kind;
            setSkills((prev) => {
              const idx = prev.findIndex((s) => s.name === name);
              const entry = { name, status, error: errMsg, kind };
              if (idx < 0) return [...prev, entry];
              const next = prev.slice();
              next[idx] = entry;
              return next;
            });
          } else if (ev.type === "sources") {
            sourcesAcc = ev.sources;
            setSources(ev.sources);
          } else if (ev.type === "done") {
            // 兜底：模型违约把终稿写在工具轮且之后不再输出 → 还原被撤回的草稿，比留白强
            if (acc.trim().length === 0 && retracted) {
              acc = retracted;
              setAnswer(acc);
            }
            doneOk = true;
            setStatus("done");
          } else if (ev.type === "error") {
            sawError = true;
            setError(ev.message);
            setStatus("error");
          }
        }
        // 仅在本轮成功完成且仍为当前运行时，把 user 与 assistant 一起写入历史
        // 注意：skill 痕迹不写入 history，实现"仅本轮"语义
        if (isCurrent() && doneOk && acc) {
          persistTurn();
        } else if (isCurrent() && !doneOk && !sawError) {
          // 流被提前关闭（代理超时 / 服务端异常收尾）：无 done 也无 error 帧就自然结束。
          // 若不收尾，status 会停在 thinking/answering——输入框锁死、stop 因 running 已复位而失效。
          // 与 error 语义一致：不落库，置 error 态解锁输入，允许用户重试。
          setError("连接中断，请重试");
          setStatus("error");
        }
      } catch (e) {
        if (e instanceof DOMException && e.name === "AbortError") {
          // 用户主动停止：保留已生成的半截答案入库，置 stopped 终态；
          // 在 thinking 阶段（acc 尚空）停止则无内容可留，仅置终态。
          // 卸载 / reset 触发的 abort 不满足条件（stopRef 为 false，或已非当前运行），静默。
          if (stopRef.current && isCurrent()) {
            if (acc) persistTurn({ stopped: true });
            setStatus("stopped");
          }
        } else if (isCurrent()) {
          setError(e instanceof Error ? e.message : "未知错误");
          setStatus("error");
        }
      } finally {
        if (isCurrent()) runningRef.current = false;
        stopRef.current = false;
      }
    },
    [client],
  );

  return {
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
    reset,
  };
}
