import { describe, it, expect, vi, beforeEach } from "vitest";

const getServerUserMock = vi.fn();
const docGetMock = vi.fn();
const dbMock = {
  collection: vi.fn(() => ({
    doc: vi.fn(() => ({
      get: docGetMock,
    })),
  })),
};

vi.mock("@/lib/firebase/admin", () => ({
  getServerUser: () => getServerUserMock(),
  getAdminDb: () => dbMock,
}));

import { getConversationForViewer } from "./conversations.server";

beforeEach(() => {
  getServerUserMock.mockReset();
  docGetMock.mockReset();
  dbMock.collection.mockClear();
});

describe("getConversationForViewer", () => {
  it("未登录返回 null", async () => {
    getServerUserMock.mockResolvedValue(null);
    expect(await getConversationForViewer("x")).toBeNull();
    expect(docGetMock).not.toHaveBeenCalled();
  });

  it("查不到或非 owner 返回 null", async () => {
    getServerUserMock.mockResolvedValue({ id: "u1", email: "a@b.com" });
    docGetMock.mockResolvedValueOnce({ exists: false });
    expect(await getConversationForViewer("x")).toBeNull();

    docGetMock.mockResolvedValueOnce({
      exists: true,
      id: "c2",
      data: () => ({ userId: "u2", title: "other", messages: [] }),
    });
    expect(await getConversationForViewer("c2")).toBeNull();
  });

  it("查询报错（DB 瞬时故障）→ 抛错", async () => {
    getServerUserMock.mockResolvedValue({ id: "u1", email: "a@b.com" });
    docGetMock.mockRejectedValue(new Error("db down"));
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(getConversationForViewer("c1")).rejects.toThrow(/载入会话失败/);
    errSpy.mockRestore();
  });

  it("owner 命中返回完整会话与 isOwner=true", async () => {
    getServerUserMock.mockResolvedValue({ id: "u1", email: "a@b.com" });
    docGetMock.mockResolvedValue({
      exists: true,
      id: "c1",
      data: () => ({
        userId: "u1",
        title: "Q",
        messages: [{ role: "user", content: "hi" }],
        createdAt: "c",
        updatedAt: "u",
      }),
    });
    const v = await getConversationForViewer("c1");
    expect(v?.isOwner).toBe(true);
    expect(v?.conversation.id).toBe("c1");
    expect(v?.conversation.messages).toHaveLength(1);
  });
});
