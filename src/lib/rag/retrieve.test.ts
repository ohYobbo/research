import { describe, it, expect, vi } from "vitest";
import { retrieveChunks } from "./retrieve";

const embedFn = async () => Array(1024).fill(0.1);

describe("retrieveChunks", () => {
  it("空 query 直接返回空，不嵌入也不查库", async () => {
    const rpc = vi.fn();
    const embedSpy = vi.fn();
    const out = await retrieveChunks({
      supabase: { rpc },
      userId: "u1",
      query: "   ",
      embedFn: embedSpy,
    });
    expect(out).toEqual([]);
    expect(rpc).not.toHaveBeenCalled();
    expect(embedSpy).not.toHaveBeenCalled();
  });

  it("嵌入 query 后调用 match_document_chunks（带 user_id/topK/阈值与查询向量）", async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: [
        {
          id: "c1",
          document_id: "d1",
          document_title: "报告A",
          seq: 0,
          content: "片段一",
          metadata: { heading: "背景" },
          similarity: 0.82,
        },
      ],
      error: null,
    });
    const out = await retrieveChunks({
      supabase: { rpc },
      userId: "u1",
      query: "什么是 X",
      topK: 3,
      minSimilarity: 0.5,
      embedFn,
    });
    expect(rpc).toHaveBeenCalledWith(
      "match_document_chunks",
      expect.objectContaining({
        match_user_id: "u1",
        match_count: 3,
        min_similarity: 0.5,
      }),
    );
    expect(rpc.mock.calls[0][1].query_embedding).toHaveLength(1024);
    expect(out).toEqual([
      {
        id: "c1",
        documentId: "d1",
        documentTitle: "报告A",
        seq: 0,
        content: "片段一",
        metadata: { heading: "背景" },
        similarity: 0.82,
      },
    ]);
  });

  it("RPC 报错时抛出", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: null, error: { message: "boom" } });
    await expect(
      retrieveChunks({ supabase: { rpc }, userId: "u1", query: "q", embedFn }),
    ).rejects.toThrow(/boom/);
  });

  it("data 为 null 时返回空数组", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: null, error: null });
    const out = await retrieveChunks({
      supabase: { rpc },
      userId: "u1",
      query: "q",
      embedFn,
    });
    expect(out).toEqual([]);
  });

  it("默认 topK/阈值回落 6 / 0.3", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: [], error: null });
    await retrieveChunks({ supabase: { rpc }, userId: "u1", query: "q", embedFn });
    expect(rpc).toHaveBeenCalledWith(
      "match_document_chunks",
      expect.objectContaining({ match_count: 6, min_similarity: 0.3 }),
    );
  });

  it("传入 docIds 作为 match_doc_ids（本会话附件范围）", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: [], error: null });
    await retrieveChunks({
      supabase: { rpc },
      userId: "u1",
      query: "q",
      docIds: ["d1", "d2"],
      embedFn,
    });
    expect(rpc).toHaveBeenCalledWith(
      "match_document_chunks",
      expect.objectContaining({ match_doc_ids: ["d1", "d2"] }),
    );
  });

  it("省略 docIds 时 match_doc_ids 回落空数组（仅全局库）", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: [], error: null });
    await retrieveChunks({ supabase: { rpc }, userId: "u1", query: "q", embedFn });
    expect(rpc).toHaveBeenCalledWith(
      "match_document_chunks",
      expect.objectContaining({ match_doc_ids: [] }),
    );
  });
});
