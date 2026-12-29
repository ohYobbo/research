import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mocks = vi.hoisted(() => ({
  getServerUser: vi.fn(),
  getAdminDb: vi.fn(),
  uploadObject: vi.fn(),
  deleteObjects: vi.fn(),
  ingest: vi.fn(),
  sweep: vi.fn(),
}));

vi.mock("@/lib/firebase/admin", () => ({
  getServerUser: mocks.getServerUser,
  getAdminDb: mocks.getAdminDb,
}));
vi.mock("@/lib/storage/gcs", () => ({
  uploadObject: mocks.uploadObject,
  deleteObjects: mocks.deleteObjects,
}));
vi.mock("@/lib/rag/ingest", () => ({ ingestDocument: mocks.ingest }));
vi.mock("@/lib/documents/orphans", () => ({
  sweepOrphanAttachments: mocks.sweep,
}));

import { POST, GET } from "./route";

const CONV_ID = "33333333-3333-4333-8333-333333333333";

interface DbOpts {
  user?: { id: string } | null;
  quotaCounts?: number[];
  insertError?: Error;
  listDocs?: Array<{
    id: string;
    title: string;
    sourceType?: string;
    status?: string;
    chunkCount?: number;
    byteSize?: number;
    createdAt?: string;
  }>;
}

function makeDb(opts: DbOpts = {}) {
  const {
    user = { id: "u1" },
    quotaCounts = [0],
    insertError,
    listDocs = [],
  } = opts;

  mocks.getServerUser.mockResolvedValue(user);

  let countIdx = 0;
  const setMock = vi.fn(async () => {
    if (insertError) throw insertError;
  });
  const updateMock = vi.fn(async () => {});
  const whereCalls: Array<[string, string, unknown]> = [];
  const orderByCalls: Array<[string, string]> = [];

  const queryObj = {
    where: (f: string, op: string, v: unknown) => {
      whereCalls.push([f, op, v]);
      return queryObj;
    },
    orderBy: (f: string, dir: string) => {
      orderByCalls.push([f, dir]);
      return queryObj;
    },
    select: () => queryObj,
    count: () => ({
      get: vi.fn(async () => {
        const val = quotaCounts[Math.min(countIdx, quotaCounts.length - 1)] ?? 0;
        countIdx++;
        return { data: () => ({ count: val }) };
      }),
    }),
    get: vi.fn(async () => ({
      empty: listDocs.length === 0,
      docs: listDocs.map((d) => ({
        id: d.id,
        data: () => ({
          title: d.title,
          sourceType: d.sourceType ?? "txt",
          status: d.status ?? "ready",
          chunkCount: d.chunkCount ?? 0,
          byteSize: d.byteSize ?? 10,
          createdAt: d.createdAt ?? "2026-07-01T00:00:00Z",
        }),
      })),
    })),
  };

  const db = {
    collection: vi.fn(() => ({
      doc: vi.fn(() => ({
        set: setMock,
        update: updateMock,
      })),
      where: queryObj.where,
    })),
    batch: () => ({
      set: vi.fn(),
      commit: vi.fn(async () => {}),
    }),
  };

  mocks.getAdminDb.mockReturnValue(db);
  return { db, setMock, updateMock, whereCalls, orderByCalls };
}

function postJson(body: unknown) {
  return new Request("http://localhost/api/documents", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /api/documents", () => {
  beforeEach(() => {
    mocks.getServerUser.mockReset();
    mocks.getAdminDb.mockReset();
    mocks.uploadObject.mockReset().mockResolvedValue(undefined);
    mocks.deleteObjects.mockReset().mockResolvedValue(undefined);
    mocks.ingest.mockReset().mockResolvedValue({ chunkCount: 3, reusedCount: 0 });
    mocks.sweep.mockReset().mockResolvedValue(0);
    vi.stubEnv("EMBEDDING_API_KEY", "k");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("未登录 → 401", async () => {
    makeDb({ user: null });
    const res = await POST(postJson({ title: "t", text: "正文" }));
    expect(res.status).toBe(401);
  });

  it("未配置 EMBEDDING_API_KEY + 文档库上传（无会话）→ 400", async () => {
    vi.stubEnv("EMBEDDING_API_KEY", "");
    makeDb();
    const res = await POST(postJson({ title: "t", text: "正文" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("嵌入");
    expect(mocks.uploadObject).not.toHaveBeenCalled();
  });

  it("未配置 EMBEDDING_API_KEY + 会话附件上传 → 200，走全文投喂（chunkCount 0）", async () => {
    vi.stubEnv("EMBEDDING_API_KEY", "");
    const { updateMock } = makeDb();
    const res = await POST(
      postJson({ title: "t", text: "正文", conversationId: CONV_ID }),
    );
    expect(res.status).toBe(200);
    expect(mocks.ingest).not.toHaveBeenCalled();
    expect((await res.json()).chunkCount).toBe(0);
    expect(updateMock).toHaveBeenCalledWith(
      expect.objectContaining({ status: "ready", chunkCount: 0 }),
    );
  });

  it("内容为空 → 400", async () => {
    makeDb();
    const res = await POST(postJson({ title: "t", text: "   " }));
    expect(res.status).toBe(400);
  });

  it("配额超限（清扫无收获）→ 400", async () => {
    vi.stubEnv("RAG_MAX_DOCS_PER_USER", "1");
    makeDb({ quotaCounts: [1] });
    const res = await POST(postJson({ title: "t", text: "正文" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("上限");
    expect(mocks.sweep).toHaveBeenCalled();
  });

  it("配额被孤儿附件占满：清扫腾出位子后复核放行", async () => {
    vi.stubEnv("RAG_MAX_DOCS_PER_USER", "2");
    makeDb({ quotaCounts: [2, 1] });
    mocks.sweep.mockResolvedValue(1);
    const res = await POST(postJson({ title: "t", text: "正文" }));
    expect(res.status).toBe(200);
    expect(mocks.sweep).toHaveBeenCalledTimes(1);
  });

  it("未超配额：不触发清扫", async () => {
    makeDb({ quotaCounts: [0] });
    const res = await POST(postJson({ title: "t", text: "正文" }));
    expect(res.status).toBe(200);
    expect(mocks.sweep).not.toHaveBeenCalled();
  });

  it("文档库上传（无会话）：一律入 RAG + 存原文件+派生md+置 ready", async () => {
    const { setMock, updateMock } = makeDb();
    const res = await POST(postJson({ title: "我的报告", text: "第一段。第二段。" }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ title: "我的报告", status: "ready", chunkCount: 3 });
    expect(typeof body.id).toBe("string");
    expect(mocks.uploadObject).toHaveBeenCalledTimes(2);
    expect(mocks.uploadObject.mock.calls[0][0]).toMatch(/^u1\/.+\.txt$/);
    expect(mocks.uploadObject.mock.calls[1][0]).toMatch(/^u1\/.+\.extract\.md$/);
    expect(mocks.ingest).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "u1", text: "第一段。第二段。" }),
    );
    expect(updateMock).toHaveBeenCalledWith(
      expect.objectContaining({ status: "ready", chunkCount: 3 }),
    );
    expect(setMock).toHaveBeenCalledWith(
      expect.objectContaining({ conversationId: null, isGlobal: true }),
    );
  });

  it("会话附件小文档（未超全文阈值）：不 ingest，chunkCount 0", async () => {
    const { updateMock } = makeDb();
    const res = await POST(
      postJson({ title: "便签", text: "很短的一句话。", conversationId: CONV_ID }),
    );
    expect(res.status).toBe(200);
    expect((await res.json()).chunkCount).toBe(0);
    expect(mocks.ingest).not.toHaveBeenCalled();
    expect(mocks.uploadObject).toHaveBeenCalledTimes(2);
    expect(updateMock).toHaveBeenCalledWith(
      expect.objectContaining({ status: "ready", chunkCount: 0 }),
    );
  });

  it("带 conversationId 上传 → 写入 conversationId 与 isGlobal=false", async () => {
    const { setMock } = makeDb();
    const res = await POST(
      postJson({ title: "附件", text: "正文", conversationId: CONV_ID }),
    );
    expect(res.status).toBe(200);
    expect(setMock).toHaveBeenCalledWith(
      expect.objectContaining({ conversationId: CONV_ID, isGlobal: false }),
    );
  });

  it("conversationId 非法 UUID → 400，不入库", async () => {
    const { setMock } = makeDb();
    const res = await POST(
      postJson({ title: "附件", text: "正文", conversationId: "conv1" }),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("UUID");
    expect(mocks.uploadObject).not.toHaveBeenCalled();
    expect(setMock).not.toHaveBeenCalled();
  });

  it("ingest 抛错 → 文档置 error，返回 500", async () => {
    vi.stubEnv("RAG_FULLTEXT_MAX_TOKENS", "1");
    const { updateMock } = makeDb();
    mocks.ingest.mockRejectedValue(new Error("嵌入失败"));
    const res = await POST(postJson({ title: "t", text: "正文" }));
    expect(res.status).toBe(500);
    expect(updateMock).toHaveBeenCalledWith(
      expect.objectContaining({ status: "error" }),
    );
  });

  it("建记录失败 → 500，补偿删除已上传的两份 GCS 文件", async () => {
    makeDb({ insertError: new Error("db down") });
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await POST(postJson({ title: "t", text: "正文" }));
    errSpy.mockRestore();
    expect(res.status).toBe(500);
    expect(mocks.deleteObjects).toHaveBeenCalledTimes(1);
    const removed = mocks.deleteObjects.mock.calls[0][0] as string[];
    expect(removed).toHaveLength(2);
    expect(removed.some((p) => /^u1\/.+\.txt$/.test(p))).toBe(true);
    expect(removed.some((p) => /^u1\/.+\.extract\.md$/.test(p))).toBe(true);
    expect((await res.json()).error).not.toContain("db down");
  });

  it("存储上传失败 → 500，不建记录，不透传底层报错", async () => {
    const { setMock } = makeDb();
    mocks.uploadObject.mockRejectedValueOnce(new Error("storage down"));
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await POST(postJson({ title: "t", text: "正文" }));
    errSpy.mockRestore();
    expect(res.status).toBe(500);
    expect(setMock).not.toHaveBeenCalled();
    const body = await res.json();
    expect(body.error).not.toContain("storage down");
    expect(body.error).toContain("请稍后重试");
  });

  it("content-length 超上限 → 413，不解析 body", async () => {
    vi.stubEnv("RAG_MAX_DOC_BYTES", "1024");
    vi.stubEnv("RAG_MAX_BINARY_BYTES", "1024");
    makeDb();
    const res = await POST(
      new Request("http://localhost/api/documents", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "content-length": "9999999",
        },
        body: JSON.stringify({ title: "t", text: "正文" }),
      }),
    );
    expect(res.status).toBe(413);
  });

  function postMultipart(filename: string, content: string | Uint8Array) {
    const boundary = "----vitest-boundary";
    const head =
      `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="file"; filename="${filename}"\r\n` +
      `Content-Type: text/plain\r\n\r\n`;
    const tail = `\r\n--${boundary}--\r\n`;
    const enc = new TextEncoder();
    const headB = enc.encode(head);
    const contentB = typeof content === "string" ? enc.encode(content) : content;
    const tailB = enc.encode(tail);
    const body = new Uint8Array(headB.length + contentB.length + tailB.length);
    body.set(headB, 0);
    body.set(contentB, headB.length);
    body.set(tailB, headB.length + contentB.length);
    return new Request("http://localhost/api/documents", {
      method: "POST",
      headers: {
        "content-type": `multipart/form-data; boundary=${boundary}`,
      },
      body,
    });
  }

  it("multipart 不支持的扩展名（.png）→ 400", async () => {
    makeDb();
    const res = await POST(postMultipart("evil.png", "not really an image"));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("不支持");
  });

  it("multipart 上传 .md → 白名单放行，sourceType 为 md", async () => {
    const { setMock } = makeDb();
    const res = await POST(postMultipart("笔记.md", "# 标题\n正文"));
    expect(res.status).toBe(200);
    expect(setMock).toHaveBeenCalledWith(
      expect.objectContaining({ sourceType: "md" }),
    );
  });

  it("multipart 非 UTF-8 编码（如 GBK）→ 400，不入库", async () => {
    const { setMock } = makeDb();
    const gbkBytes = new Uint8Array([
      0xd6, 0xd0, 0xce, 0xc4, 0xce, 0xc4, 0xb5, 0xb5, 0xa3, 0xac,
      0xd6, 0xd0, 0xce, 0xc4, 0xc4, 0xda, 0xc8, 0xdd, 0xa1, 0xa3,
    ]);
    const res = await POST(postMultipart("旧文档.txt", gbkBytes));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("UTF-8");
    expect(mocks.uploadObject).not.toHaveBeenCalled();
    expect(setMock).not.toHaveBeenCalled();
  });

  it("multipart 含 NUL 字节 → 400", async () => {
    makeDb();
    const res = await POST(postMultipart("fake.txt", "abc\u0000def"));
    expect(res.status).toBe(400);
  });

  it("正常 UTF-8 中文 + 偶发替换字符 → 放行", async () => {
    const { setMock } = makeDb();
    const text = `${"这是一段正常的中文内容。".repeat(20)}`;
    const res = await POST(postMultipart("正常.txt", text));
    expect(res.status).toBe(200);
    expect(setMock).toHaveBeenCalled();
  });
});

describe("GET /api/documents", () => {
  beforeEach(() => {
    mocks.getServerUser.mockReset();
    mocks.getAdminDb.mockReset();
    mocks.sweep.mockReset().mockResolvedValue(0);
  });

  function getReq(qs = "") {
    return new Request(`http://localhost/api/documents${qs}`);
  }

  it("无 conversationId：仅返全局库（isGlobal=true），按时间倒序并返回 snake_case 契约", async () => {
    const { whereCalls, orderByCalls } = makeDb({
      listDocs: [
        { id: "d2", title: "B", status: "ready", chunkCount: 2, createdAt: "2026-07-02T00:00:00Z" },
        { id: "d1", title: "A", status: "processing", chunkCount: 0, createdAt: "2026-07-01T00:00:00Z" },
      ],
    });
    const res = await GET(getReq());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.documents.map((d: { id: string }) => d.id)).toEqual(["d2", "d1"]);
    expect(body.documents[0]).toMatchObject({
      id: "d2",
      title: "B",
      status: "ready",
      chunk_count: 2,
    });
    expect(whereCalls).toEqual([
      ["userId", "==", "u1"],
      ["isGlobal", "==", true],
    ]);
    expect(orderByCalls).toEqual([["createdAt", "desc"]]);
  });

  it("带 conversationId：按 conversationId 过滤该会话附件", async () => {
    const { whereCalls } = makeDb({ listDocs: [] });
    const res = await GET(getReq(`?conversationId=${CONV_ID}`));
    expect(res.status).toBe(200);
    expect(whereCalls).toEqual([
      ["userId", "==", "u1"],
      ["conversationId", "==", CONV_ID],
    ]);
  });

  it("conversationId 非法 UUID → 400，不发查询", async () => {
    const { whereCalls } = makeDb();
    const res = await GET(getReq("?conversationId=conv1"));
    expect(res.status).toBe(400);
    expect(whereCalls).toHaveLength(0);
  });

  it("全局库视图顺带清扫孤儿附件；会话附件视图不清扫", async () => {
    makeDb();
    await GET(getReq());
    expect(mocks.sweep).toHaveBeenCalledTimes(1);
    mocks.sweep.mockClear();
    await GET(getReq(`?conversationId=${CONV_ID}`));
    expect(mocks.sweep).not.toHaveBeenCalled();
  });

  it("未登录 → 401", async () => {
    makeDb({ user: null });
    expect((await GET(getReq())).status).toBe(401);
  });
});
