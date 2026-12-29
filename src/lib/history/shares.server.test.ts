import { describe, it, expect, vi, beforeEach } from "vitest";

const docGetMock = vi.fn();
const dbMock = {
  collection: vi.fn(() => ({
    doc: vi.fn(() => ({
      get: docGetMock,
    })),
  })),
};

vi.mock("@/lib/firebase/admin", () => ({
  getAdminDb: () => dbMock,
}));

import { getSharedTurn } from "./shares.server";

beforeEach(() => {
  docGetMock.mockReset();
  dbMock.collection.mockClear();
});

describe("getSharedTurn", () => {
  it("查不到返回 null", async () => {
    docGetMock.mockResolvedValue({ exists: false });
    expect(await getSharedTurn("x")).toBeNull();
  });

  it("命中返回 id/title/messages", async () => {
    docGetMock.mockResolvedValue({
      exists: true,
      id: "s1",
      data: () => ({
        title: "Q",
        messages: [
          { role: "user", content: "q" },
          { role: "assistant", content: "a" },
        ],
      }),
    });
    const t = await getSharedTurn("s1");
    expect(dbMock.collection).toHaveBeenCalledWith("shared_turns");
    expect(t?.id).toBe("s1");
    expect(t?.messages.length).toBe(2);
  });

  it("异常返回 null", async () => {
    docGetMock.mockRejectedValue(new Error("boom"));
    expect(await getSharedTurn("s1")).toBeNull();
  });
});
