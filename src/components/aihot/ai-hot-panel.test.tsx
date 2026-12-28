import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const mocks = vi.hoisted(() => ({ fetchAiHot: vi.fn() }));
vi.mock("@/lib/aihot/client", () => ({ fetchAiHot: mocks.fetchAiHot }));

import { AiHotPanel } from "./ai-hot-panel";

const TOPICS = {
  view: "hot",
  entries: [
    {
      id: "t1",
      title: "热点第一条",
      url: "https://example.com/1",
      source: "公众号：某某",
      sourceCount: 25,
      timestamp: "2026-07-29T11:00:00.000Z",
    },
    { id: "t2", title: "热点第二条", sourceCount: 7 },
    { id: "t3", title: "热点第三条", sourceCount: 3 },
    { id: "t4", title: "热点第四条", sourceCount: 2 },
  ],
};

const ITEMS = {
  view: "latest",
  entries: [
    {
      id: "i1",
      title: "条目第一条",
      url: "https://example.com/i1",
      source: "Hacker News",
      summary: "这是一段中文摘要，说明这条到底讲了什么。",
      timestamp: "2026-07-29T10:00:00.000Z",
    },
  ],
};

/**
 * 按 view 返回不同数据的默认替身。覆盖值传 Error 表示该视图失败——
 * 必须在被调用时才 throw，不能预先造 `Promise.reject`（那会在没人 await 之前
 * 就变成 unhandled rejection，把整个测试文件染成红色）。
 */
function routeByView(over: Record<string, unknown> = {}) {
  return async ({ view }: { view: string }) => {
    if (view in over) {
      const value = over[view];
      if (value instanceof Error) throw value;
      return value;
    }
    return view === "hot" ? TOPICS : { ...ITEMS, view };
  };
}

async function openDrawer() {
  await userEvent.click(screen.getByRole("button", { name: "AI热点" }));
  return screen.findByRole("dialog", { name: "AI热点" });
}

describe("AiHotPanel", () => {
  beforeEach(() => {
    mocks.fetchAiHot.mockReset().mockImplementation(routeByView());
  });
  afterEach(() => vi.restoreAllMocks());

  it("默认不拉数据，点「AI热点」才打开并拉取默认的热点视图", async () => {
    render(<AiHotPanel />);
    expect(mocks.fetchAiHot).not.toHaveBeenCalled();

    await openDrawer();

    expect(mocks.fetchAiHot).toHaveBeenCalledTimes(1);
    expect(mocks.fetchAiHot.mock.calls[0][0]).toMatchObject({ view: "hot" });
    expect(await screen.findByText("热点第一条")).toBeTruthy();
  });

  it("热点卡片展示信源数，强调色只给前三名", async () => {
    render(<AiHotPanel />);
    await openDrawer();

    expect(await screen.findByText("25 源")).toBeTruthy();

    const rankOf = (title: string) =>
      screen.getByText(title).parentElement?.parentElement
        ?.previousElementSibling?.className ?? "";
    expect(rankOf("热点第一条")).toContain("text-brand-text");
    expect(rankOf("热点第三条")).toContain("text-brand-text");
    expect(rankOf("热点第四条")).toContain("text-steel");
  });

  it("不造合成分数：卡片上只有信源数这一个原始事实", async () => {
    render(<AiHotPanel />);
    await openDrawer();
    await screen.findByText("热点第一条");

    expect(screen.queryByText(/评分|热度指数|综合分/)).toBeNull();
  });

  it("条目视图与热点视图同一种版式：一样有序号，一样不铺摘要", async () => {
    render(<AiHotPanel />);
    await openDrawer();
    await userEvent.click(screen.getByRole("button", { name: "最新" }));

    const title = await screen.findByText("条目第一条");
    // 序号在标题所在卡片的最前面（与热点视图同构）
    expect(title.parentElement?.parentElement?.previousElementSibling?.textContent).toBe(
      "1",
    );
    // 摘要不再铺在卡片上——切标签时卡片高度不该变一倍
    expect(screen.queryByText(/这是一段中文摘要/)).toBeNull();
    expect(document.querySelector(".line-clamp-2")).toBeNull();
  });

  it("meta 行给出来源与相对时间", async () => {
    render(<AiHotPanel />);
    await openDrawer();

    expect(await screen.findByText(/公众号：某某 ·/)).toBeTruthy();
  });

  it("切标签按需拉取，切回去用缓存不重复请求", async () => {
    render(<AiHotPanel />);
    await openDrawer();
    await screen.findByText("热点第一条");

    await userEvent.click(screen.getByRole("button", { name: "论文" }));
    await screen.findByText("条目第一条");
    expect(mocks.fetchAiHot).toHaveBeenCalledTimes(2);
    expect(mocks.fetchAiHot.mock.calls[1][0]).toMatchObject({ view: "paper" });

    // 切回热点：本次打开已经拉过，不该再打一次
    await userEvent.click(screen.getByRole("button", { name: "热点" }));
    await screen.findByText("热点第一条");
    expect(mocks.fetchAiHot).toHaveBeenCalledTimes(2);
  });

  it("重新打开抽屉会重新拉取（时效数据不能给上次的缓存）", async () => {
    render(<AiHotPanel />);
    await openDrawer();
    await screen.findByText("热点第一条");

    await userEvent.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "AI热点" })).toBeNull(),
    );

    await openDrawer();
    await waitFor(() => expect(mocks.fetchAiHot).toHaveBeenCalledTimes(2));
  });

  it("标签常驻，不等数据到达（某个视图挂了还能切去别的）", async () => {
    mocks.fetchAiHot.mockReturnValue(new Promise(() => {}));
    render(<AiHotPanel />);
    await openDrawer();

    for (const label of ["热点", "最新", "模型", "产品", "行业", "论文", "技巧"]) {
      expect(screen.getByRole("button", { name: label })).toBeTruthy();
    }
  });

  it("加载中出骨架屏而不是转圈，且各视图共用同一份（不按位置定制）", async () => {
    mocks.fetchAiHot.mockReturnValue(new Promise(() => {}));
    render(<AiHotPanel />);
    await openDrawer();

    const skeleton = await screen.findByTestId("ai-hot-skeleton");
    expect(skeleton.querySelectorAll(".skeleton-bar").length).toBe(8);
    // Spinner 带 role="status"，回退成转圈即为回归
    expect(screen.queryByRole("status")).toBeNull();

    // 切视图不换骨架版式——卡片本来就同高，骨架没有"跟着变"的理由
    await userEvent.click(screen.getByRole("button", { name: "最新" }));
    expect(
      screen.getByTestId("ai-hot-skeleton").querySelectorAll(".skeleton-bar").length,
    ).toBe(8);
  });

  it("拉取失败时展示错误，且切到别的标签能恢复（错误不堵死整个抽屉）", async () => {
    mocks.fetchAiHot.mockImplementation(
      routeByView({ hot: new Error("读取 AI 热点失败（502）") }),
    );
    render(<AiHotPanel />);
    await openDrawer();

    expect(await screen.findByText("读取 AI 热点失败（502）")).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: "最新" }));
    expect(await screen.findByText("条目第一条")).toBeTruthy();
    // 上一个视图的报错不该挂在新视图下面
    expect(screen.queryByText("读取 AI 热点失败（502）")).toBeNull();
  });

  it("空结果如实说暂无条目，不显示空列表", async () => {
    mocks.fetchAiHot.mockResolvedValue({ view: "hot", entries: [] });
    render(<AiHotPanel />);
    await openDrawer();

    expect(await screen.findByText(/暂时没有条目/)).toBeTruthy();
  });

  it("整张卡片即原文链接（新窗口 + noopener）", async () => {
    render(<AiHotPanel />);
    await openDrawer();

    const link = await screen.findByRole("link", { name: /打开原文：热点第一条/ });
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toContain("noopener");
    expect(link.className).toContain("rounded-xl");
    expect(link.className).toContain("border-hairline");
  });

  it("没有 url 的条目退化成不可点卡片，不假装可点", async () => {
    render(<AiHotPanel />);
    await openDrawer();

    expect(await screen.findByText("热点第二条")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /热点第二条/ })).toBeNull();
  });

  it("标题一行截断并留原生 title 兜底", async () => {
    render(<AiHotPanel />);
    await openDrawer();

    const title = await screen.findByText("热点第一条");
    expect(title.className).toContain("truncate");
    expect(title.getAttribute("title")).toBe("热点第一条");
  });

  it("底部常驻时效提示，完整口径挂在 title 上", async () => {
    render(<AiHotPanel />);
    await openDrawer();

    const hint = screen.getByText(/AI 热点非实时推送/);
    expect(hint.getAttribute("title")).toContain("独立信源");
  });

  it("是贴右侧的全高抽屉，遮罩不糊身后内容", async () => {
    render(<AiHotPanel />);
    const drawer = await openDrawer();

    expect(drawer.className).toContain("inset-y-0");
    expect(drawer.className).toContain("right-0");
    expect(drawer.className).toContain("max-w-[630px]");
    expect(screen.getByTestId("aihot-drawer-overlay").className).not.toContain(
      "backdrop-blur",
    );
  });

  it("列表滚动不串给身后的对话区", async () => {
    render(<AiHotPanel />);
    await openDrawer();

    const scroller = (await screen.findByText("热点第一条")).closest("ul")
      ?.parentElement;
    expect(scroller?.className).toContain("overflow-y-auto");
    expect(scroller?.className).toContain("overscroll-contain");
  });

  it("打开把焦点收进抽屉，关闭还给触发按钮", async () => {
    render(<AiHotPanel />);
    const trigger = screen.getByRole("button", { name: "AI热点" });
    await userEvent.click(trigger);

    const drawer = await screen.findByRole("dialog", { name: "AI热点" });
    expect(drawer.getAttribute("tabindex")).toBe("-1");
    expect(drawer).toHaveFocus();

    await userEvent.keyboard("{Escape}");
    expect(trigger).toHaveFocus();
  });

  it("点遮罩关闭，点抽屉内部不误关", async () => {
    render(<AiHotPanel />);
    await openDrawer();

    await userEvent.click(screen.getByText("AI热点", { selector: "h2" }));
    expect(screen.queryByRole("dialog", { name: "AI热点" })).not.toBeNull();

    await userEvent.click(screen.getByTestId("aihot-drawer-overlay"));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "AI热点" })).toBeNull(),
    );
  });
});
