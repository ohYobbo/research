import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  ingest: vi.fn(),
  sweep: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
vi.mock("@/lib/rag/ingest", () => ({ ingestDocument: mocks.ingest }));
vi.mock("@/lib/documents/orphans", () => ({
  sweepOrphanAttachments: mocks.sweep,
}));

import { POST, GET } from "./route";

// conversation_id 是 uuid 列，路由已加合法性校验，桩数据统一用合法 UUID
const CONV_ID = "33333333-3333-4333-8333-333333333333";

interface SupaOpts {
  user?: { id: string } | null;
  quotaCount?: number;
  uploadError?: { message: string } | null;
  insertError?: { message: string } | null;
}

function makeSupabase(opts: SupaOpts = {}) {
  const {
    user = { id: "u1" },
    quotaCount = 0,
    uploadError = null,
    insertError = null,
  } = opts;
  const updateBuilder = { eq: vi.fn().mockResolvedValue({ error: null }) };
  const docsTable = {
    select: vi.fn().mockResolvedValue({ count: quotaCount, error: null }),
    insert: vi.fn().mockResolvedValue({ error: insertError }),
    update: vi.fn().mockReturnValue(updateBuilder),
  };
  const chunksTable = { insert: vi.fn().mockResolvedValue({ error: null }) };
  const upload = vi.fn().mockResolvedValue({ error: uploadError });
  const remove = vi.fn().mockResolvedValue({ error: null });
  return {
    auth: { getUser: vi.fn().mockResolvedValue({ data: { user } }) },
    from: vi.fn((t: string) => (t === "documents" ? docsTable : chunksTable)),
    storage: { from: vi.fn().mockReturnValue({ upload, remove }) },
    _docsTable: docsTable,
    _updateBuilder: updateBuilder,
    _upload: upload,
    _remove: remove,
  };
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
    mocks.createClient.mockReset();
    mocks.ingest.mockReset().mockResolvedValue({ chunkCount: 3, reusedCount: 0 });
    mocks.sweep.mockReset().mockResolvedValue(0);
    vi.stubEnv("EMBEDDING_API_KEY", "k");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("未登录 → 401", async () => {
    mocks.createClient.mockResolvedValue(makeSupabase({ user: null }));
    const res = await POST(postJson({ title: "t", text: "正文" }));
    expect(res.status).toBe(401);
  });

  it("未配置 EMBEDDING_API_KEY + 文档库上传（无会话）→ 400（文档库唯一消费路径是检索，需嵌入）", async () => {
    vi.stubEnv("EMBEDDING_API_KEY", "");
    const supa = makeSupabase();
    mocks.createClient.mockResolvedValue(supa);
    const res = await POST(postJson({ title: "t", text: "正文" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("嵌入");
    expect(supa._upload).not.toHaveBeenCalled();
  });

  it("未配置 EMBEDDING_API_KEY + 会话附件上传 → 200，走全文投喂（不 ingest，chunk_count 0）", async () => {
    vi.stubEnv("EMBEDDING_API_KEY", "");
    const supa = makeSupabase();
    mocks.createClient.mockResolvedValue(supa);
    const res = await POST(
      postJson({ title: "t", text: "正文", conversationId: CONV_ID }),
    );
    expect(res.status).toBe(200);
    expect(mocks.ingest).not.toHaveBeenCalled();
    expect((await res.json()).chunkCount).toBe(0);
    expect(supa._docsTable.update).toHaveBeenCalledWith(
      expect.objectContaining({ status: "ready", chunk_count: 0 }),
    );
  });

  it("内容为空 → 400", async () => {
    mocks.createClient.mockResolvedValue(makeSupabase());
    const res = await POST(postJson({ title: "t", text: "   " }));
    expect(res.status).toBe(400);
  });

  it("配额超限（清扫无收获）→ 400", async () => {
    vi.stubEnv("RAG_MAX_DOCS_PER_USER", "1");
    mocks.createClient.mockResolvedValue(makeSupabase({ quotaCount: 1 }));
    const res = await POST(postJson({ title: "t", text: "正文" }));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toContain("上限");
    // 配额吃紧时应先尝试清孤儿附件
    expect(mocks.sweep).toHaveBeenCalled();
  });

  it("配额被孤儿附件占满：清扫腾出位子后复核放行", async () => {
    vi.stubEnv("RAG_MAX_DOCS_PER_USER", "2");
    const supa = makeSupabase();
    // 首查 2（占满）→ 清扫掉 1 个孤儿 → 复核 1 → 放行
    supa._docsTable.select
      .mockResolvedValueOnce({ count: 2, error: null })
      .mockResolvedValueOnce({ count: 1, error: null });
    mocks.sweep.mockResolvedValue(1);
    mocks.createClient.mockResolvedValue(supa);
    const res = await POST(postJson({ title: "t", text: "正文" }));
    expect(res.status).toBe(200);
    expect(mocks.sweep).toHaveBeenCalledTimes(1);
  });

  it("未超配额：不触发清扫", async () => {
    mocks.createClient.mockResolvedValue(makeSupabase({ quotaCount: 0 }));
    const res = await POST(postJson({ title: "t", text: "正文" }));
    expect(res.status).toBe(200);
    expect(mocks.sweep).not.toHaveBeenCalled();
  });

  it("文档库上传（无会话）：一律入 RAG（大小无关）+ 存原文件+派生md+置 ready", async () => {
    // 不设 RAG_FULLTEXT_MAX_TOKENS：短文本本会走全文投喂，但文档库无视大小一律 ingest
    const supa = makeSupabase();
    mocks.createClient.mockResolvedValue(supa);
    const res = await POST(postJson({ title: "我的报告", text: "第一段。第二段。" }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ title: "我的报告", status: "ready", chunkCount: 3 });
    expect(typeof body.id).toBe("string");
    // 两次上传：原文件（.txt）+ 派生 markdown（.extract.md），均以 user_id 开头
    expect(supa._upload).toHaveBeenCalledTimes(2);
    expect(supa._upload.mock.calls[0][0]).toMatch(/^u1\/.+\.txt$/);
    expect(supa._upload.mock.calls[1][0]).toMatch(/^u1\/.+\.extract\.md$/);
    // ingest 被调用（text = 归一化 markdown）、且 doc 记录置 ready
    expect(mocks.ingest).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "u1", text: "第一段。第二段。" }),
    );
    expect(supa._docsTable.update).toHaveBeenCalledWith(
      expect.objectContaining({ status: "ready", chunk_count: 3 }),
    );
    // 无 conversationId → 进全局库（conversation_id 为空）
    expect(supa._docsTable.insert).toHaveBeenCalledWith(
      expect.objectContaining({ conversation_id: null }),
    );
  });

  it("会话附件小文档（未超全文阈值）：不 ingest，chunk_count 0，走全文投喂", async () => {
    const supa = makeSupabase();
    mocks.createClient.mockResolvedValue(supa);
    const res = await POST(
      postJson({ title: "便签", text: "很短的一句话。", conversationId: CONV_ID }),
    );
    expect(res.status).toBe(200);
    expect((await res.json()).chunkCount).toBe(0);
    expect(mocks.ingest).not.toHaveBeenCalled();
    expect(supa._upload).toHaveBeenCalledTimes(2);
    expect(supa._docsTable.update).toHaveBeenCalledWith(
      expect.objectContaining({ status: "ready", chunk_count: 0 }),
    );
  });

  it("带 conversationId 上传 → insert 写入 conversation_id（作为会话附件）", async () => {
    const supa = makeSupabase();
    mocks.createClient.mockResolvedValue(supa);
    const res = await POST(
      postJson({ title: "附件", text: "正文", conversationId: CONV_ID }),
    );
    expect(res.status).toBe(200);
    expect(supa._docsTable.insert).toHaveBeenCalledWith(
      expect.objectContaining({ conversation_id: CONV_ID }),
    );
  });

  it("conversationId 非法 UUID → 400，不入库", async () => {
    const supa = makeSupabase();
    mocks.createClient.mockResolvedValue(supa);
    const res = await POST(
      postJson({ title: "附件", text: "正文", conversationId: "conv1" }),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("UUID");
    expect(supa._upload).not.toHaveBeenCalled();
    expect(supa._docsTable.insert).not.toHaveBeenCalled();
  });

  it("ingest 抛错 → 文档置 error，返回 500", async () => {
    vi.stubEnv("RAG_FULLTEXT_MAX_TOKENS", "1"); // 触发 ingest 路径才能测其抛错
    const supa = makeSupabase();
    mocks.createClient.mockResolvedValue(supa);
    mocks.ingest.mockRejectedValue(new Error("嵌入失败"));
    const res = await POST(postJson({ title: "t", text: "正文" }));
    expect(res.status).toBe(500);
    expect(supa._docsTable.update).toHaveBeenCalledWith(
      expect.objectContaining({ status: "error" }),
    );
  });

  it("建记录失败 → 500，补偿删除已上传的原文件（不留存储孤儿对象）", async () => {
    const supa = makeSupabase({ insertError: { message: "db down" } });
    mocks.createClient.mockResolvedValue(supa);
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await POST(postJson({ title: "t", text: "正文" }));
    errSpy.mockRestore();
    expect(res.status).toBe(500);
    // 上传成功但入库失败：应回收刚上传的对象（路径 = {user_id}/{doc_id}.{ext}）
    expect(supa._remove).toHaveBeenCalledTimes(1);
    const removed = supa._remove.mock.calls[0][0] as string[];
    expect(removed).toHaveLength(2); // 原文件 + 派生 md 一并回收
    expect(removed.some((p) => /^u1\/.+\.txt$/.test(p))).toBe(true);
    expect(removed.some((p) => /^u1\/.+\.extract\.md$/.test(p))).toBe(true);
    expect((await res.json()).error).not.toContain("db down");
  });

  it("存储上传失败 → 500，不建记录，统一文案不透传 Storage 原始报错", async () => {
    const supa = makeSupabase({ uploadError: { message: "storage down" } });
    mocks.createClient.mockResolvedValue(supa);
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await POST(postJson({ title: "t", text: "正文" }));
    errSpy.mockRestore();
    expect(res.status).toBe(500);
    expect(supa._docsTable.insert).not.toHaveBeenCalled();
    const body = await res.json();
    expect(body.error).not.toContain("storage down");
    expect(body.error).toContain("请稍后重试");
  });

  it("content-length 超上限 → 413，不解析 body", async () => {
    vi.stubEnv("RAG_MAX_DOC_BYTES", "1024");
    vi.stubEnv("RAG_MAX_BINARY_BYTES", "1024"); // 预检取最大档，二进制档也需压低
    mocks.createClient.mockResolvedValue(makeSupabase());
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

  // jsdom 的 FormData/File 与 undici Request 跨实现不兼容，手工构造 multipart 报文。
  // content 支持 Uint8Array，以便发送非法 UTF-8 字节（编码检测用例）。
  function postMultipart(filename: string, content: string | Uint8Array) {
    const boundary = "----vitest-boundary";
    const head =
      `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="file"; filename="${filename}"\r\n` +
      `Content-Type: text/plain\r\n\r\n`;
    const tail = `\r\n--${boundary}--\r\n`;
    // 不用 Blob（jsdom 的 Blob 与 undici Request 跨 realm 不兼容），手工拼字节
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

  it("multipart 不支持的扩展名（.png）→ 400（服务端白名单）", async () => {
    mocks.createClient.mockResolvedValue(makeSupabase());
    const res = await POST(postMultipart("evil.png", "not really an image"));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toContain("不支持");
  });

  it("multipart 上传 .md → 白名单放行，sourceType 为 md", async () => {
    const supa = makeSupabase();
    mocks.createClient.mockResolvedValue(supa);
    const res = await POST(postMultipart("笔记.md", "# 标题\n正文"));
    expect(res.status).toBe(200);
    expect(supa._docsTable.insert).toHaveBeenCalledWith(
      expect.objectContaining({ source_type: "md" }),
    );
  });

  it("multipart 非 UTF-8 编码（如 GBK）→ 400 提示转存，不入库", async () => {
    const supa = makeSupabase();
    mocks.createClient.mockResolvedValue(supa);
    // GBK 编码的「中文文档」字节序列，按 UTF-8 解码将产出大量 U+FFFD
    const gbkBytes = new Uint8Array([
      0xd6, 0xd0, 0xce, 0xc4, 0xce, 0xc4, 0xb5, 0xb5, 0xa3, 0xac,
      0xd6, 0xd0, 0xce, 0xc4, 0xc4, 0xda, 0xc8, 0xdd, 0xa1, 0xa3,
    ]);
    const res = await POST(postMultipart("旧文档.txt", gbkBytes));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toContain("UTF-8");
    expect(supa._upload).not.toHaveBeenCalled();
    expect(supa._docsTable.insert).not.toHaveBeenCalled();
  });

  it("multipart 含 NUL 字节（二进制特征）→ 400", async () => {
    mocks.createClient.mockResolvedValue(makeSupabase());
    const res = await POST(postMultipart("fake.txt", "abc\u0000def"));
    expect(res.status).toBe(400);
  });

  it("正常 UTF-8 中文 + 偶发替换字符（占比低于阈值）→ 放行", async () => {
    const supa = makeSupabase();
    mocks.createClient.mockResolvedValue(supa);
    const text = `${"这是一段正常的中文内容。".repeat(20)}�`;
    const res = await POST(postMultipart("正常.txt", text));
    expect(res.status).toBe(200);
    expect(supa._docsTable.insert).toHaveBeenCalled();
  });
});

describe("GET /api/documents", () => {
  beforeEach(() => {
    mocks.createClient.mockReset();
    mocks.sweep.mockReset().mockResolvedValue(0);
  });

  function makeGetSupabase(docs: unknown[]) {
    const isNull = vi.fn().mockResolvedValue({ data: docs, error: null });
    const eq = vi.fn().mockResolvedValue({ data: docs, error: null });
    const order = vi.fn(() => ({ is: isNull, eq }));
    return {
      supa: {
        auth: {
          getUser: vi.fn().mockResolvedValue({ data: { user: { id: "u1" } } }),
        },
        from: vi.fn(() => ({ select: vi.fn(() => ({ order })) })),
      },
      isNull,
      eq,
      order,
    };
  }
  function getReq(qs = "") {
    return new Request(`http://localhost/api/documents${qs}`);
  }

  it("无 conversationId：仅返全局库（conversation_id 为空），按时间倒序", async () => {
    const docs = [
      { id: "d2", title: "B", status: "ready", chunk_count: 2 },
      { id: "d1", title: "A", status: "processing", chunk_count: 0 },
    ];
    const { supa, isNull, eq, order } = makeGetSupabase(docs);
    mocks.createClient.mockResolvedValue(supa);
    const res = await GET(getReq());
    expect(res.status).toBe(200);
    expect((await res.json()).documents).toEqual(docs);
    expect(order).toHaveBeenCalledWith("created_at", { ascending: false });
    expect(isNull).toHaveBeenCalledWith("conversation_id", null);
    expect(eq).not.toHaveBeenCalled();
  });

  it("带 conversationId：返该会话附件（eq conversation_id）", async () => {
    const { supa, isNull, eq } = makeGetSupabase([]);
    mocks.createClient.mockResolvedValue(supa);
    const res = await GET(getReq(`?conversationId=${CONV_ID}`));
    expect(res.status).toBe(200);
    expect(eq).toHaveBeenCalledWith("conversation_id", CONV_ID);
    expect(isNull).not.toHaveBeenCalled();
  });

  it("conversationId 非法 UUID → 400，不发查询", async () => {
    const { supa, isNull, eq } = makeGetSupabase([]);
    mocks.createClient.mockResolvedValue(supa);
    const res = await GET(getReq("?conversationId=conv1"));
    expect(res.status).toBe(400);
    expect(eq).not.toHaveBeenCalled();
    expect(isNull).not.toHaveBeenCalled();
  });

  it("全局库视图顺带清扫孤儿附件；会话附件视图不清扫（高频路径）", async () => {
    const { supa } = makeGetSupabase([]);
    mocks.createClient.mockResolvedValue(supa);
    await GET(getReq());
    expect(mocks.sweep).toHaveBeenCalledTimes(1);
    mocks.sweep.mockClear();
    await GET(getReq(`?conversationId=${CONV_ID}`));
    expect(mocks.sweep).not.toHaveBeenCalled();
  });

  it("未登录 → 401", async () => {
    mocks.createClient.mockResolvedValue({
      auth: {
        getUser: vi.fn().mockResolvedValue({ data: { user: null } }),
      },
    });
    const res = await GET(getReq());
    expect(res.status).toBe(401);
  });
});
