import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const mocks = vi.hoisted(() => ({ fetchHot: vi.fn() }));
vi.mock("@/lib/hot/client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/hot/client")>(
    "@/lib/hot/client",
  );
  return { ...actual, fetchHotTopics: mocks.fetchHot };
});

import { useEffect } from "react";
import {
  ComposerInboxProvider,
  useComposerInbox,
} from "@/components/layout/composer-inbox-context";
import { HotListPanel } from "./hot-list-panel";

const payload = (over: Record<string, unknown> = {}) => ({
  today: "2026-07-27",
  coverage: "今天是 2026-07-27。各榜数据日期：微博 2026-07-27、知乎 2026-07-25。",
  boards: [
    {
      platform: "weibo",
      label: "微博",
      dataDate: "2026-07-27",
      current: true,
      items: [
        { rank: 1, title: "微博第一条", url: "https://s.weibo.com/x", hot: "996237" },
        { rank: 2, title: "微博第二条", url: "", hot: "88" },
        { rank: 4, title: "微博第四条", url: "https://s.weibo.com/y", hot: "66" },
      ],
    },
    {
      platform: "zhihu",
      label: "知乎",
      dataDate: "2026-07-25",
      current: false,
      items: [{ rank: 1, title: "知乎旧榜", url: "", hot: "98 万热度" }],
    },
  ],
  crossPlatformTopics: [
    {
      title: "跨平台大事",
      platforms: [
        { platform: "weibo", label: "微博", rank: 1 },
        { platform: "zhihu", label: "知乎", rank: 3 },
      ],
      bestRank: 1,
      platformCount: 2,
      daysOnBoard: 3,
      url: "https://s.weibo.com/big",
    },
  ],
  ...over,
});

/** 输入框侧的接收器替身：按 PromptInput 的方式登记进通道，记录收到的文字 */
function FakeComposer({ received }: { received: string[] }) {
  const inbox = useComposerInbox();
  useEffect(() => {
    if (!inbox) return;
    inbox.register((text) => received.push(text));
    return () => inbox.register(null);
  }, [inbox, received]);
  return null;
}

function renderPanel(received: string[] = []) {
  return render(
    <ComposerInboxProvider>
      <HotListPanel />
      <FakeComposer received={received} />
    </ComposerInboxProvider>,
  );
}

describe("HotListPanel", () => {
  beforeEach(() => {
    mocks.fetchHot.mockReset().mockResolvedValue(payload());
  });
  afterEach(() => vi.restoreAllMocks());

  it("默认不拉数据，点「社媒热榜」才打开并拉取", async () => {
    renderPanel();
    expect(mocks.fetchHot).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "社媒热榜" }));

    expect(await screen.findByRole("dialog", { name: "社媒热榜" })).toBeTruthy();
    expect(mocks.fetchHot).toHaveBeenCalledTimes(1);
  });

  it("默认展示跨平台视图，三个原始事实并列、无合成评分", async () => {
    renderPanel();
    await userEvent.click(screen.getByRole("button", { name: "社媒热榜" }));

    expect(await screen.findByText("跨平台大事")).toBeTruthy();
    const meta = screen.getByText(/最好第 1 名/);
    expect(meta.textContent).toContain("连续 3 天");
    // 底部摊开各平台实际的名次
    expect(meta.textContent).toContain("微博 1");
    expect(meta.textContent).toContain("知乎 3");
    // 不造分数：任何"分/评分/热度指数"字样出现即为回归
    expect(screen.queryByText(/评分|热度指数|综合分/)).toBeNull();
  });

  it("跨平台卡片不再挂「N平台」标签，跨平台标签也不带图标和条数", async () => {
    renderPanel();
    await userEvent.click(screen.getByRole("button", { name: "社媒热榜" }));

    // 标签只印名字
    const tab = await screen.findByRole("button", { name: "跨平台" });
    expect(tab.querySelector("svg")).toBeNull();
    // 卡片上不再有「2平台」这种数量标签
    expect(screen.queryByText(/^\d+平台$/)).toBeNull();
  });

  it("抽屉头部只留标题，不写使用说明", async () => {
    renderPanel();
    await userEvent.click(screen.getByRole("button", { name: "社媒热榜" }));
    await screen.findByRole("dialog", { name: "社媒热榜" });

    expect(screen.queryByText(/点卡片在新标签打开原文/)).toBeNull();
    expect(screen.getByText("社媒热榜", { selector: "h2" })).toBeTruthy();
  });

  it("平台标签只印平台名，数据日期收进 hover 提示", async () => {
    renderPanel();
    await userEvent.click(screen.getByRole("button", { name: "社媒热榜" }));

    // 标签上只有平台名，日期不常驻（8 个标签会变成一排日期噪音）
    const zhihu = await screen.findByRole("button", { name: "知乎" });
    expect(screen.getByRole("button", { name: "微博" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /知乎\s*07-25/ })).toBeNull();

    // 但日期不能查不到：hover/focus 给出，且非当日要明说
    fireEvent.focus(zhihu);
    expect(screen.getByRole("tooltip").textContent).toBe(
      "数据日期 2026-07-25（非当日）",
    );
    fireEvent.blur(zhihu);

    fireEvent.focus(screen.getByRole("button", { name: "微博" }));
    expect(screen.getByRole("tooltip").textContent).toBe("数据日期 2026-07-27");
  });

  it("底部常驻时效提示，完整口径挂在 title 上", async () => {
    renderPanel();
    await userEvent.click(screen.getByRole("button", { name: "社媒热榜" }));

    const hint = await screen.findByText(
      "各平台信息非实时采取，仅更新当日热榜数据",
    );
    expect(hint.getAttribute("title")).toContain("各榜数据日期");
    // 不再拿一条横线把它和列表隔开
    expect(hint.className).not.toContain("border-t");
  });

  it("切到某平台后展示该平台榜单，热度只给数值、不冠平台名", async () => {
    renderPanel();
    await userEvent.click(screen.getByRole("button", { name: "社媒热榜" }));
    await userEvent.click(await screen.findByRole("button", { name: "微博" }));

    expect(screen.getByText("微博第一条")).toBeTruthy();
    // 上游原文 996237 → 展示层统一成万热度
    expect(screen.getByText("99.6万热度")).toBeTruthy();
    expect(screen.queryByText("996237")).toBeNull();
    expect(screen.queryByText(/微博 99.6万热度/)).toBeNull();
    expect(screen.queryByText("跨平台大事")).toBeNull();
  });

  it("热度单位跨平台统一成「万热度」（仅展示层，接口仍是上游原文）", async () => {
    renderPanel();
    await userEvent.click(screen.getByRole("button", { name: "社媒热榜" }));
    // 知乎上游给的是「98 万热度」，微博给的是裸数字，展示后单位一致
    await userEvent.click(await screen.findByRole("button", { name: "知乎" }));
    expect(screen.getByText("98万热度")).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: "微博" }));
    expect(screen.getByText("99.6万热度")).toBeTruthy();
  });

  it("平台卡片是「序号 + 标题 + 热度」单行结构，标题一行截断以保持等高", async () => {
    renderPanel();
    await userEvent.click(screen.getByRole("button", { name: "社媒热榜" }));
    await userEvent.click(await screen.findByRole("button", { name: "微博" }));

    const title = screen.getByText("微博第一条");
    expect(title.className).toContain("truncate");
    // 两行截断会让长短标题的卡片不等高，这里必须是一行
    expect(title.className).not.toContain("line-clamp-2");
    // 标题与热度同处一行（左右分列），热度在标题的同级后面
    const row = title.parentElement;
    expect(row?.textContent).toBe("微博第一条99.6万热度");
  });

  it("每条是一张卡片，整张卡片即原文链接（新窗口 + noopener）", async () => {
    renderPanel();
    await userEvent.click(screen.getByRole("button", { name: "社媒热榜" }));
    await userEvent.click(await screen.findByRole("button", { name: "微博" }));

    const link = screen.getByRole("link", { name: /打开原文：微博第一条/ });
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toContain("noopener");
    // 卡片形态：标题在链接内部，链接本身是带边框的卡片（不是一行文字加个跳转图标）
    expect(link.textContent).toContain("微博第一条");
    expect(link.className).toContain("rounded-xl");
    expect(link.className).toContain("border-hairline");
    // 单独的跳转图标已取消：一张卡片只有一个可点区域
    expect(link.querySelectorAll("a")).toHaveLength(0);
  });

  it("没有 url 的条目退化成不可点卡片，不假装可点", async () => {
    renderPanel();
    await userEvent.click(screen.getByRole("button", { name: "社媒热榜" }));
    await userEvent.click(await screen.findByRole("button", { name: "微博" }));

    expect(screen.getByText("微博第二条")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /微博第二条/ })).toBeNull();
  });

  it("点卡片不再往输入框投文字，抽屉也不关（唯一动作是打开原文）", async () => {
    const received: string[] = [];
    renderPanel(received);
    await userEvent.click(screen.getByRole("button", { name: "社媒热榜" }));
    await userEvent.click(await screen.findByRole("button", { name: "微博" }));

    // 用没有 url 的那条点击：不触发 jsdom 的导航未实现噪音，也足以验证「无副作用」
    await userEvent.click(screen.getByText("微博第二条"));

    expect(received).toHaveLength(0);
    expect(screen.queryByRole("dialog", { name: "社媒热榜" })).not.toBeNull();
  });

  it("加载中出骨架屏而不是转圈（版式先占住，数据到了是填进去不是炸出来）", async () => {
    // 永不 resolve：把面板钉在加载态
    mocks.fetchHot.mockReturnValue(new Promise(() => {}));
    renderPanel();
    await userEvent.click(screen.getByRole("button", { name: "社媒热榜" }));

    expect(await screen.findByTestId("hot-list-skeleton")).toBeTruthy();
    // Spinner 带 role="status"，回退成转圈即为回归
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("空库时如实说暂无数据，不显示空榜", async () => {
    mocks.fetchHot.mockResolvedValue(
      payload({ boards: [], crossPlatformTopics: [] }),
    );
    renderPanel();
    await userEvent.click(screen.getByRole("button", { name: "社媒热榜" }));

    expect(await screen.findByText(/暂时没有社媒热榜数据/)).toBeTruthy();
  });

  it("拉取失败时展示错误，不静默留白", async () => {
    mocks.fetchHot.mockRejectedValue(new Error("读取社媒热榜失败（500）"));
    renderPanel();
    await userEvent.click(screen.getByRole("button", { name: "社媒热榜" }));

    expect(await screen.findByText("读取社媒热榜失败（500）")).toBeTruthy();
  });

  it("是贴右侧的全高抽屉，不是居中弹窗（居中会盖住输入框）", async () => {
    renderPanel();
    await userEvent.click(screen.getByRole("button", { name: "社媒热榜" }));

    const drawer = await screen.findByRole("dialog", { name: "社媒热榜" });
    const cls = drawer.className;
    // 贴右、全高
    expect(cls).toContain("inset-y-0");
    expect(cls).toContain("right-0");
    // 宽度 630 = 原 420 的 1.5 倍（卡片化后一行放得下标题+热度）
    expect(cls).toContain("max-w-[630px]");
    // 居中弹窗的痕迹不该回来
    expect(cls).not.toContain("max-h-[");
    expect(drawer.parentElement?.className).not.toContain("justify-center");
  });

  it("遮罩不糊身后内容（侧抽屉的立意就是对话区还看得见）", async () => {
    renderPanel();
    await userEvent.click(screen.getByRole("button", { name: "社媒热榜" }));
    await screen.findByRole("dialog", { name: "社媒热榜" });

    expect(screen.getByTestId("hot-drawer-overlay").className).not.toContain(
      "backdrop-blur",
    );
  });

  it("打开把焦点收进抽屉，关闭还给触发按钮（声明了 aria-modal 就得管焦点）", async () => {
    renderPanel();
    const trigger = screen.getByRole("button", { name: "社媒热榜" });
    await userEvent.click(trigger);

    const drawer = await screen.findByRole("dialog", { name: "社媒热榜" });
    expect(drawer.getAttribute("tabindex")).toBe("-1");
    expect(drawer).toHaveFocus();

    await userEvent.keyboard("{Escape}");
    expect(trigger).toHaveFocus();
  });

  it("列表滚动不串给身后的对话区", async () => {
    renderPanel();
    await userEvent.click(screen.getByRole("button", { name: "社媒热榜" }));
    await userEvent.click(await screen.findByRole("button", { name: "微博" }));

    const scroller = screen.getByText("微博第一条").closest("ul")?.parentElement;
    expect(scroller?.className).toContain("overflow-y-auto");
    expect(scroller?.className).toContain("overscroll-contain");
  });

  it("数据到达时内容整体入场一次，切平台标签不重播", async () => {
    renderPanel();
    await userEvent.click(screen.getByRole("button", { name: "社媒热榜" }));

    const tabs = await screen.findByRole("button", { name: "微博" });
    const content = tabs.closest(".enter-up");
    expect(content).not.toBeNull();

    // 切标签复用同一个容器（不重新挂载）→ 不会再播一次入场
    await userEvent.click(tabs);
    expect(screen.getByText("微博第一条").closest(".enter-up")).toBe(content);
  });

  it("强调色只给前三名，热度火苗不抢眼", async () => {
    renderPanel();
    await userEvent.click(screen.getByRole("button", { name: "社媒热榜" }));
    await userEvent.click(await screen.findByRole("button", { name: "微博" }));

    const badgeOf = (title: string) =>
      screen.getByText(title).parentElement?.parentElement?.previousElementSibling
        ?.className ?? "";
    expect(badgeOf("微博第一条")).toContain("text-brand-text");
    expect(badgeOf("微博第四条")).toContain("text-steel");
    // 火苗跟着热度走灰色：一屏几十个绿火苗之后强调绿就不是重点色了
    expect(
      screen.getByText("99.6万热度").parentElement?.className,
    ).not.toContain("text-brand-text");
  });

  it("截断的标题留了原生 title 兜底", async () => {
    renderPanel();
    await userEvent.click(screen.getByRole("button", { name: "社媒热榜" }));
    await userEvent.click(await screen.findByRole("button", { name: "微博" }));

    const titleEl = screen.getByText("微博第一条");
    expect(titleEl.className).toContain("truncate");
    expect(titleEl.getAttribute("title")).toBe("微博第一条");
  });

  it("点遮罩关闭抽屉", async () => {
    renderPanel();
    await userEvent.click(screen.getByRole("button", { name: "社媒热榜" }));
    await screen.findByRole("dialog", { name: "社媒热榜" });

    await userEvent.click(screen.getByTestId("hot-drawer-overlay"));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "社媒热榜" })).toBeNull(),
    );
  });

  it("点抽屉内部不会误关（事件不冒泡到遮罩）", async () => {
    renderPanel();
    await userEvent.click(screen.getByRole("button", { name: "社媒热榜" }));
    const drawer = await screen.findByRole("dialog", { name: "社媒热榜" });

    await userEvent.click(screen.getByText("社媒热榜", { selector: "h2" }));
    expect(drawer).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: "社媒热榜" })).not.toBeNull();
  });

  it("Esc 关闭抽屉", async () => {
    renderPanel();
    await userEvent.click(screen.getByRole("button", { name: "社媒热榜" }));
    await screen.findByRole("dialog", { name: "社媒热榜" });

    await userEvent.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "社媒热榜" })).toBeNull(),
    );
  });
});
