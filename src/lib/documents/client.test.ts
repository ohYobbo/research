import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  listDocuments,
  uploadDocument,
  deleteDocument,
  bindDocument,
} from "./client";

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

function ok(body: unknown) {
  return { ok: true, status: 200, json: async () => body } as Response;
}
function fail(status: number, body: unknown) {
  return { ok: false, status, json: async () => body } as Response;
}

describe("documents client", () => {
  it("listDocuments：GET /api/documents，snake_case 映射为 camelCase", async () => {
    fetchMock.mockResolvedValue(
      ok({
        documents: [
          { id: "d1", title: "A", status: "ready", chunk_count: 3 },
          { id: "d2", title: "B", status: "processing", chunk_count: 0 },
        ],
      }),
    );
    const docs = await listDocuments();
    expect(fetchMock.mock.calls[0][0]).toBe("/api/documents");
    expect(docs).toEqual([
      { id: "d1", title: "A", status: "ready", chunkCount: 3 },
      { id: "d2", title: "B", status: "processing", chunkCount: 0 },
    ]);
  });

  it("listDocuments：非 2xx 抛错", async () => {
    fetchMock.mockResolvedValue(fail(500, {}));
    await expect(listDocuments()).rejects.toThrow();
  });

  it("listDocuments：带 conversationId 走会话附件查询参数", async () => {
    fetchMock.mockResolvedValue(ok({ documents: [] }));
    await listDocuments({ conversationId: "conv1" });
    expect(fetchMock.mock.calls[0][0]).toBe("/api/documents?conversationId=conv1");
  });

  it("uploadDocument：POST multipart（file 字段），返回新文档", async () => {
    fetchMock.mockResolvedValue(
      ok({ id: "d9", title: "报告", status: "ready", chunkCount: 5 }),
    );
    const file = new File(["正文"], "报告.txt", { type: "text/plain" });
    const doc = await uploadDocument(file);
    expect(fetchMock.mock.calls[0][0]).toBe("/api/documents");
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.method).toBe("POST");
    expect(init.body).toBeInstanceOf(FormData);
    expect((init.body as FormData).get("file")).toBe(file);
    expect(doc).toMatchObject({
      id: "d9",
      title: "报告",
      status: "ready",
      chunkCount: 5,
    });
  });

  it("uploadDocument：失败时抛出后端 error 文案", async () => {
    fetchMock.mockResolvedValue(fail(400, { error: "文档超过大小上限" }));
    await expect(uploadDocument(new File(["x"], "x.txt"))).rejects.toThrow(
      "文档超过大小上限",
    );
  });

  it("uploadDocument：带 conversationId 时 form 含 conversationId（会话附件）", async () => {
    fetchMock.mockResolvedValue(ok({ id: "d1", title: "t", status: "ready", chunkCount: 1 }));
    await uploadDocument(new File(["x"], "x.txt"), { conversationId: "conv1" });
    const form = (fetchMock.mock.calls[0][1] as RequestInit).body as FormData;
    expect(form.get("conversationId")).toBe("conv1");
  });

  it("deleteDocument：DELETE /api/documents/{id}", async () => {
    fetchMock.mockResolvedValue(ok({ ok: true }));
    await deleteDocument("d1");
    expect(fetchMock.mock.calls[0][0]).toBe("/api/documents/d1");
    expect((fetchMock.mock.calls[0][1] as RequestInit).method).toBe("DELETE");
  });

  it("bindDocument：PATCH 带 conversationId（字符串=绑定，null=存入库）", async () => {
    fetchMock.mockResolvedValue(ok({ ok: true }));
    await bindDocument("d1", "conv1");
    expect(fetchMock.mock.calls[0][0]).toBe("/api/documents/d1");
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(init.body as string)).toEqual({ conversationId: "conv1" });

    fetchMock.mockResolvedValue(ok({ ok: true }));
    await bindDocument("d1", null);
    expect(JSON.parse((fetchMock.mock.calls[1][1] as RequestInit).body as string)).toEqual({
      conversationId: null,
    });
  });
});
