import { describe, it, expect, vi, beforeEach } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { sweepOrphanAttachments } from "./orphans";

interface Doc {
  id: string;
  storage_path: string | null;
  conversation_id: string;
}

interface Opts {
  docs?: Doc[];
  docsErr?: { message: string } | null;
  aliveConvIds?: string[];
  convErr?: { message: string } | null;
  delErr?: { message: string } | null;
}

function makeSupabase(opts: Opts = {}) {
  const {
    docs = [],
    docsErr = null,
    aliveConvIds = [],
    convErr = null,
    delErr = null,
  } = opts;
  // documents.select().not().lt() → 候选；conversations.select().in() → 存活会话
  const lt = vi.fn().mockResolvedValue({ data: docs, error: docsErr });
  const docsNot = vi.fn(() => ({ lt }));
  const delIn = vi.fn().mockResolvedValue({ error: delErr });
  const documentsTable = {
    select: vi.fn(() => ({ not: docsNot })),
    delete: vi.fn(() => ({ in: delIn })),
  };
  const convIn = vi.fn().mockResolvedValue({
    data: aliveConvIds.map((id) => ({ id })),
    error: convErr,
  });
  const conversationsTable = { select: vi.fn(() => ({ in: convIn })) };
  const remove = vi.fn().mockResolvedValue({ error: null });
  const supa = {
    from: vi.fn((t: string) =>
      t === "documents" ? documentsTable : conversationsTable,
    ),
    storage: { from: vi.fn(() => ({ remove })) },
  };
  return {
    supa: supa as unknown as SupabaseClient,
    lt,
    delIn,
    convIn,
    remove,
    documentsTable,
    conversationsTable,
  };
}

const CONV_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CONV_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

describe("sweepOrphanAttachments", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("无候选（近 24h 内或没有会话附件）→ 0，不查会话不删数据", async () => {
    const { supa, delIn, conversationsTable } = makeSupabase({ docs: [] });
    expect(await sweepOrphanAttachments(supa)).toBe(0);
    expect(conversationsTable.select).not.toHaveBeenCalled();
    expect(delIn).not.toHaveBeenCalled();
  });

  it("候选的会话都还在 → 0，不删", async () => {
    const { supa, delIn } = makeSupabase({
      docs: [{ id: "d1", storage_path: "u1/d1.txt", conversation_id: CONV_A }],
      aliveConvIds: [CONV_A],
    });
    expect(await sweepOrphanAttachments(supa)).toBe(0);
    expect(delIn).not.toHaveBeenCalled();
  });

  it("清理孤儿：删行 + best-effort 删原文件，返回清理数；存活会话的附件不动", async () => {
    const { supa, delIn, remove } = makeSupabase({
      docs: [
        { id: "d1", storage_path: "u1/d1.txt", conversation_id: CONV_A },
        { id: "d2", storage_path: null, conversation_id: CONV_A },
        { id: "d3", storage_path: "u1/d3.md", conversation_id: CONV_B },
      ],
      aliveConvIds: [CONV_B],
    });
    expect(await sweepOrphanAttachments(supa)).toBe(2);
    expect(delIn).toHaveBeenCalledWith("id", ["d1", "d2"]);
    // 只清有路径的；d3 属存活会话不动
    expect(remove).toHaveBeenCalledWith(["u1/d1.txt"]);
  });

  it("候选查询按「conversation_id 非空 + 超过保护期」过滤（lt created_at）", async () => {
    const { supa, lt, documentsTable } = makeSupabase({ docs: [] });
    await sweepOrphanAttachments(supa);
    expect(documentsTable.select).toHaveBeenCalledWith(
      "id, storage_path, conversation_id",
    );
    expect(lt).toHaveBeenCalledWith("created_at", expect.any(String));
  });

  it("删行失败 → 0，不动存储（best-effort 不抛）", async () => {
    const { supa, remove } = makeSupabase({
      docs: [{ id: "d1", storage_path: "u1/d1.txt", conversation_id: CONV_A }],
      aliveConvIds: [],
      delErr: { message: "db down" },
    });
    expect(await sweepOrphanAttachments(supa)).toBe(0);
    expect(remove).not.toHaveBeenCalled();
  });

  it("候选/会话查询报错 → 0（降级不打断调用方）", async () => {
    const a = makeSupabase({ docsErr: { message: "boom" } });
    expect(await sweepOrphanAttachments(a.supa)).toBe(0);
    const b = makeSupabase({
      docs: [{ id: "d1", storage_path: null, conversation_id: CONV_A }],
      convErr: { message: "boom" },
    });
    expect(await sweepOrphanAttachments(b.supa)).toBe(0);
    expect(b.delIn).not.toHaveBeenCalled();
  });
});
