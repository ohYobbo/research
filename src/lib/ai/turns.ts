import type { ChatMessage, MessageAttachment, SourceRef } from "./types";

/** 一轮问答:用户提问 + 对应的助手回答（用于内容区逐轮回看的分页单元）。 */
export interface Turn {
  question: string;
  answer: string;
  /** 该轮助手回答的引用来源（仅联网作答的轮才有） */
  sources?: SourceRef[];
  /** 该轮提问携带的附件（输入框「+」上传，显示在问题气泡） */
  attachments?: MessageAttachment[];
  /** 该轮为用户主动停止的半截答案，回显「已停止生成」标记 */
  stopped?: boolean;
}

/**
 * 把扁平的消息序列（user, assistant, user, assistant, ...）配对成轮。
 * 每个 user 与紧随其后的 assistant 配成一轮；末尾若有落单的 user（理论上不出现，
 * 因为历史只在一轮成功完成时整对写入），answer 记为空串，保证不丢提问。
 */
export function pairUp(messages: ChatMessage[]): Turn[] {
  const turns: Turn[] = [];
  for (let i = 0; i < messages.length; i++) {
    if (messages[i].role !== "user") continue;
    const next = messages[i + 1];
    const paired = next && next.role === "assistant";
    const atts = messages[i].attachments;
    turns.push({
      question: messages[i].content,
      answer: paired ? next.content : "",
      // 仅当助手消息确有来源时附上，保持无来源轮的形态干净
      ...(paired && next.sources && next.sources.length > 0
        ? { sources: next.sources }
        : {}),
      ...(atts && atts.length > 0 ? { attachments: atts } : {}),
      ...(paired && next.stopped ? { stopped: true } : {}),
    });
    if (paired) i++;
  }
  return turns;
}
