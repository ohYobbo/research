import { describe, it, expect, vi, beforeEach } from "vitest";

const sstate: { row: { data: unknown; error: unknown } } = {
  row: { data: null, error: null },
};

function makeBuilder() {
  const b: Record<string, (...a: unknown[]) => unknown> = {};
  for (const m of ["select", "eq", "maybeSingle"]) {
    b[m] = () => b;
  }
  (b as unknown as { then: (r: (v: unknown) => void) => void }).then = (
    resolve,
  ) => resolve(sstate.row);
  return b;
}
const fromMock = vi.fn(() => makeBuilder());
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({ from: fromMock })),
}));

import { getSharedTurn } from "./shares.server";

beforeEach(() => {
  sstate.row = { data: null, error: null };
  fromMock.mockClear();
});

describe("getSharedTurn", () => {
  it("查不到返回 null", async () => {
    sstate.row = { data: null, error: null };
    expect(await getSharedTurn("x")).toBeNull();
  });

  it("命中返回 id/title/messages", async () => {
    sstate.row = {
      data: {
        id: "s1",
        title: "Q",
        messages: [
          { role: "user", content: "q" },
          { role: "assistant", content: "a" },
        ],
      },
      error: null,
    };
    const t = await getSharedTurn("s1");
    expect(fromMock).toHaveBeenCalledWith("shared_turns");
    expect(t?.id).toBe("s1");
    expect(t?.messages.length).toBe(2);
  });

  it("error 返回 null", async () => {
    sstate.row = { data: null, error: { message: "boom" } };
    expect(await getSharedTurn("s1")).toBeNull();
  });
});
