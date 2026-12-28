import type {
  ChatMessage,
  ChatRole,
  MessageAttachment,
  SourceRef,
} from "./types";

/**
 * DB jsonb → ChatMessage[] 的形状校验。此前三处直接 `as ChatMessage[]` 强转，
 * 脏数据（手工改库、历史版本残留、异形导入）会原样进 pairUp / 渲染层崩掉整页。
 * 策略：骨架字段（role/content）不合法的条目整条丢弃；可选字段（sources/
 * attachments/stopped）异形时丢字段留条目——渲染处对它们均有可选判断。
 */

const ROLES: ReadonlySet<string> = new Set(["user", "assistant", "system"]);

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function normalizeSources(v: unknown): SourceRef[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out = v.filter(
    (s): s is SourceRef =>
      isRecord(s) && typeof s.index === "number" && typeof s.title === "string",
  );
  return out.length > 0 ? out : undefined;
}

function normalizeAttachments(v: unknown): MessageAttachment[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out = v.filter(
    (a): a is MessageAttachment =>
      isRecord(a) && typeof a.id === "string" && typeof a.name === "string",
  );
  return out.length > 0 ? out : undefined;
}

export function asChatMessages(value: unknown): ChatMessage[] {
  if (!Array.isArray(value)) return [];
  const out: ChatMessage[] = [];
  for (const item of value) {
    if (!isRecord(item)) continue;
    if (typeof item.role !== "string" || !ROLES.has(item.role)) continue;
    if (typeof item.content !== "string") continue;
    // 字段顺序与 persistTurn 落库一致（role/content/sources/attachments/stopped），
    // 乐观锁冲突合并的同轮判重走 JSON.stringify，顺序漂移会造成误判不同轮
    const msg: ChatMessage = {
      role: item.role as ChatRole,
      content: item.content,
    };
    const sources = normalizeSources(item.sources);
    if (sources) msg.sources = sources;
    const attachments = normalizeAttachments(item.attachments);
    if (attachments) msg.attachments = attachments;
    if (item.stopped === true) msg.stopped = true;
    out.push(msg);
  }
  return out;
}
