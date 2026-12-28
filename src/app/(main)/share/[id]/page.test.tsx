import { describe, it, expect, vi, beforeEach } from "vitest";
import type { SharedTurn } from "@/lib/history/types";

const getSharedTurnMock = vi.fn<(id: string) => Promise<SharedTurn | null>>();
vi.mock("@/lib/history/shares.server", () => ({
  getSharedTurn: (id: string) => getSharedTurnMock(id),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: vi.fn(async () => ({ data: { user: null } })) },
  })),
}));
vi.mock("@/components/layout/chat-view", () => ({
  ChatView: () => null,
}));

const headerStore = new Map<string, string>();
vi.mock("next/headers", () => ({
  headers: async () => ({
    get: (k: string) => headerStore.get(k) ?? null,
  }),
}));

import { generateMetadata } from "./page";

const snapshot: SharedTurn = {
  id: "s1",
  title: "什么是第一性原理",
  messages: [
    { role: "user", content: "什么是第一性原理" },
    { role: "assistant", content: "回到最基本的公理\n重新推导" },
  ],
};

beforeEach(() => {
  getSharedTurnMock.mockReset();
  getSharedTurnMock.mockResolvedValue(snapshot);
  headerStore.clear();
  vi.unstubAllEnvs();
});

const params = Promise.resolve({ id: "s1" });

describe("share 页 generateMetadata", () => {
  it("正常快照：title/description/og 三者对齐", async () => {
    headerStore.set("host", "datahub-research.addnewer.com");
    const meta = await generateMetadata({ params });
    expect(meta.title).toBe("深入分析 - AiHead");
    expect(meta.description).toBe("回到最基本的公理 重新推导");
    expect(meta.openGraph).toMatchObject({
      title: "深入分析 - AiHead",
      description: "回到最基本的公理 重新推导",
    });
  });

  it("og:image 从请求头推导绝对 URL（X-Forwarded-* 优先于 Host）", async () => {
    headerStore.set("host", "127.0.0.1:3000");
    headerStore.set("x-forwarded-host", "datahub-research.addnewer.com");
    headerStore.set("x-forwarded-proto", "https");
    const meta = await generateMetadata({ params });
    expect(meta.openGraph).toMatchObject({
      images: ["https://datahub-research.addnewer.com/og-share.png"],
    });
  });

  it("SITE_URL 显式配置时覆盖请求头推导", async () => {
    vi.stubEnv("SITE_URL", "https://cfg.example.com");
    headerStore.set("host", "datahub-research.addnewer.com");
    const meta = await generateMetadata({ params });
    expect(meta.openGraph).toMatchObject({
      images: ["https://cfg.example.com/og-share.png"],
    });
  });

  it("无 SITE_URL 且无 host 头：回退 localhost", async () => {
    const meta = await generateMetadata({ params });
    expect(meta.openGraph).toMatchObject({
      images: ["http://localhost:3000/og-share.png"],
    });
  });

  it("无 assistant 回答：description 回退固定文案", async () => {
    getSharedTurnMock.mockResolvedValue({
      id: "s1",
      title: "只有提问",
      messages: [{ role: "user", content: "只有提问" }],
    });
    const meta = await generateMetadata({ params });
    expect(meta.description).toBe("来自 AiHead 的问答分享");
  });

  it("查不到快照：返回空对象沿用根 metadata", async () => {
    getSharedTurnMock.mockResolvedValue(null);
    const meta = await generateMetadata({ params });
    expect(meta).toEqual({});
  });
});
