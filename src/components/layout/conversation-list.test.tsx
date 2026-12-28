import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const listConversations = vi.fn();
const renameConversation = vi.fn().mockResolvedValue(undefined);
const deleteConversation = vi.fn().mockResolvedValue(undefined);
const getConversation = vi.fn();
vi.mock("@/lib/history/conversations", () => ({
  listConversations: (...a: unknown[]) => listConversations(...a),
  renameConversation: (...a: unknown[]) => renameConversation(...a),
  deleteConversation: (...a: unknown[]) => deleteConversation(...a),
  getConversation: (...a: unknown[]) => getConversation(...a),
}));
// 会话切换 provider 依赖 next/navigation；列表项点选不在本测试覆盖，桩成常量路径 + 空 router。
vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push: vi.fn() }),
}));
// 会话项点选走 onClick(pushState)，<Link href> 仅作兜底：测试里桩成普通 <a>（剥掉 prefetch），断言 href。
vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    prefetch: _prefetch,
    ...rest
  }: {
    href: string;
    children?: unknown;
    prefetch?: boolean;
    [key: string]: unknown;
  }) => (
    <a href={href} {...rest}>
      {children as import("react").ReactNode}
    </a>
  ),
}));

import { ConversationList } from "./conversation-list";
import { ActiveConversationProvider } from "./active-conversation-context";

/** 列表组件依赖会话切换 provider（openConversation），统一包一层渲染。 */
const renderList = (ui: React.ReactElement) =>
  render(ui, { wrapper: ActiveConversationProvider });

/** 数据层已改分页返回：{items, hasMore}。默认单页到底。 */
const page = (
  items: Array<{ id: string; title: string; updatedAt: string }>,
  hasMore = false,
) => ({ items, hasMore });

/**
 * 可手动触发的假 IntersectionObserver（jsdom 没有真的；setup 里的空桩不会回调）。
 * 组件每次 enabled 翻转都会新建一个 observer，故触发一律取最后一个实例。
 * disconnect 后不再回调，与真实语义一致——想复现"同一帧内连触发两次"就在一个 act 里连调两次
 * （此时 React 还没重渲染、cleanup 未跑，observer 仍在，正是并发护栏要挡的情形）。
 */
class FakeIO {
  static instances: FakeIO[] = [];
  disconnected = false;
  /** 被观察的元素：用来断言组件把 root / target 接对了（接反在真实浏览器里会彻底失效） */
  targets: Element[] = [];
  root: Element | null;
  constructor(
    private cb: (entries: Array<{ isIntersecting: boolean }>) => void,
    options?: IntersectionObserverInit,
  ) {
    this.root = (options?.root as Element | null) ?? null;
    FakeIO.instances.push(this);
  }
  observe(el: Element) {
    this.targets.push(el);
  }
  unobserve() {}
  disconnect() {
    this.disconnected = true;
  }
  takeRecords() {
    return [];
  }
  fire() {
    if (!this.disconnected) this.cb([{ isIntersecting: true }]);
  }
}
const lastIO = () => FakeIO.instances[FakeIO.instances.length - 1];
/**
 * 等到 observer 真的建起来。**别省这一步**：observer 在 effect 里创建，而
 * `waitFor(() => 列表文字出现)` 只等到 DOM 提交，effect 可能还差一拍——机器负载高时
 * 就会偶发 `lastIO()` 为 undefined（本文件曾因此闪测）。
 * 判据是「最后一个实例存在且未断开」：加载中/失败时它是断开的，加载完 enabled 翻回 true
 * 会新建一个，正好对应"此刻可以触发"。
 */
const waitForObserver = () =>
  waitFor(() => expect(lastIO()?.disconnected).toBe(false));
/** 模拟哨兵滚进视口；observer 已断开时自然是 no-op（真实 IO 亦然） */
const scrollSentinelIntoView = (times = 1) => {
  for (let i = 0; i < times; i++) lastIO()?.fire();
};
/** 手动控制 resolve/reject 的 promise，用来构造在途请求 */
function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  listConversations.mockReset();
  renameConversation.mockClear();
  deleteConversation.mockClear();
  FakeIO.instances = [];
  vi.stubGlobal("IntersectionObserver", FakeIO);
});
afterEach(() => vi.unstubAllGlobals());

describe("ConversationList", () => {
  it("空列表显示占位", async () => {
    listConversations.mockResolvedValue(page([]));
    renderList(<ConversationList activeId={null} refreshKey={0} />);
    await waitFor(() =>
      expect(screen.getByText("暂无历史记录")).toBeInTheDocument(),
    );
  });

  it("展示'最近'分组标签", () => {
    listConversations.mockResolvedValue(page([]));
    renderList(<ConversationList activeId={null} refreshKey={0} />);
    expect(screen.getByText("最近")).toBeInTheDocument();
  });

  it("渲染会话标题，每项是指向 /c/{id} 的链接", async () => {
    listConversations.mockResolvedValue(page([
      { id: "1", title: "第一条", updatedAt: "u1" },
      { id: "2", title: "第二条", updatedAt: "u2" },
    ]));
    renderList(<ConversationList activeId={null} refreshKey={0} />);
    await waitFor(() => expect(screen.getByText("第一条")).toBeInTheDocument());
    expect(screen.getByText("第一条").closest("a")).toHaveAttribute(
      "href",
      "/c/1",
    );
    expect(screen.getByText("第二条").closest("a")).toHaveAttribute(
      "href",
      "/c/2",
    );
  });

  it("activeId 命中项的行高亮 bg-hairline", async () => {
    listConversations.mockResolvedValue(page([
      { id: "1", title: "选中项", updatedAt: "u" },
    ]));
    renderList(<ConversationList activeId="1" refreshKey={0} />);
    await waitFor(() => expect(screen.getByText("选中项")).toBeInTheDocument());
    expect(screen.getByText("选中项").parentElement?.className).toContain(
      "bg-hairline",
    );
  });

  it("重命名：点铅笔→输入→回车，调用 renameConversation 并更新标题", async () => {
    listConversations.mockResolvedValue(page([
      { id: "1", title: "旧标题", updatedAt: "u" },
    ]));
    renderList(<ConversationList activeId={null} refreshKey={0} />);
    await waitFor(() => expect(screen.getByText("旧标题")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "重命名" }));
    const input = screen.getByRole("textbox");
    await userEvent.clear(input);
    await userEvent.type(input, "新标题{Enter}");

    await waitFor(() =>
      expect(renameConversation).toHaveBeenCalledWith("1", "新标题"),
    );
    expect(screen.getByText("新标题")).toBeInTheDocument();
  });

  it("删除：点垃圾桶弹确认框，确认后调用 deleteConversation 并移除该项", async () => {
    listConversations.mockResolvedValue(page([
      { id: "1", title: "待删", updatedAt: "u" },
    ]));
    const onDeleted = vi.fn();
    renderList(
      <ConversationList
        activeId={null}
        refreshKey={0}
        onDeleted={onDeleted}
      />,
    );
    await waitFor(() => expect(screen.getByText("待删")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "删除会话" }));
    const dialog = screen.getByRole("dialog");
    expect(dialog).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "删除" }));

    await waitFor(() => expect(deleteConversation).toHaveBeenCalledWith("1"));
    expect(screen.queryByText("待删")).not.toBeInTheDocument();
    expect(onDeleted).toHaveBeenCalledWith("1");
  });

  it("hasMore 时末尾挂哨兵骨架而非按钮，滚进视口即以最后一项 updatedAt 为游标追加下一页并去重", async () => {
    listConversations
      .mockResolvedValueOnce(
        page(
          [
            { id: "1", title: "第一条", updatedAt: "t1" },
            { id: "2", title: "第二条", updatedAt: "t2" },
          ],
          true,
        ),
      )
      .mockResolvedValueOnce(
        page([
          { id: "2", title: "第二条", updatedAt: "t2" }, // 翻页间隙重复项，应去重
          { id: "3", title: "第三条", updatedAt: "t3" },
        ]),
      );
    renderList(<ConversationList activeId={null} refreshKey={0} />);
    await waitFor(() => expect(screen.getByText("第二条")).toBeInTheDocument());

    // 常态下没有"加载更多"按钮、也不摆假加载态，只有一个空闲哨兵
    expect(
      screen.queryByRole("button", { name: "加载更多" }),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId("conversation-list-sentinel")).toBeInTheDocument();
    expect(
      screen.queryByTestId("conversation-list-more-skeleton"),
    ).not.toBeInTheDocument();

    // 接线：observer 的 root 必须是滚动容器、target 必须是容器内的哨兵。
    // 接反了真实浏览器里 isIntersecting 恒 false（自动加载彻底失效），但纯回调式的测试照样绿。
    await waitForObserver();
    const scroll = screen.getByTestId("conversation-list-scroll");
    expect(lastIO().root).toBe(scroll);
    expect(lastIO().targets).toEqual([
      screen.getByTestId("conversation-list-sentinel"),
    ]);
    expect(scroll.contains(lastIO().targets[0])).toBe(true);

    await act(async () => scrollSentinelIntoView());

    await waitFor(() => expect(screen.getByText("第三条")).toBeInTheDocument());
    // 游标 = 第一页最后一项的 updatedAt
    expect(listConversations).toHaveBeenLastCalledWith({ before: "t2" });
    // 去重：第二条只出现一次
    expect(screen.getAllByText("第二条")).toHaveLength(1);
    // 第二页 hasMore=false → 哨兵撤掉
    expect(
      screen.queryByTestId("conversation-list-sentinel"),
    ).not.toBeInTheDocument();
  });

  it("加载中才铺骨架条，空闲哨兵不摆假加载态", async () => {
    const second = deferred<ReturnType<typeof page>>();
    listConversations
      .mockResolvedValueOnce(
        page([{ id: "1", title: "第一条", updatedAt: "t1" }], true),
      )
      .mockReturnValueOnce(second.promise);
    renderList(<ConversationList activeId={null} refreshKey={0} />);
    await waitFor(() => expect(screen.getByText("第一条")).toBeInTheDocument());
    expect(
      screen.queryByTestId("conversation-list-more-skeleton"),
    ).not.toBeInTheDocument();

    await waitForObserver();
    await act(async () => scrollSentinelIntoView());
    expect(
      screen.getByTestId("conversation-list-more-skeleton"),
    ).toBeInTheDocument();

    // 第二页仍 hasMore=true：哨兵留着，但骨架必须收掉——这样才锁得住
    // 「骨架跟随 loadingMore」而不是「跟随 hasMore」（后者会退回常驻假加载态）
    await act(async () => {
      second.resolve(
        page([{ id: "2", title: "第二条", updatedAt: "t2" }], true),
      );
    });
    expect(screen.getByTestId("conversation-list-sentinel")).toBeInTheDocument();
    expect(
      screen.queryByTestId("conversation-list-more-skeleton"),
    ).not.toBeInTheDocument();
  });

  it("hasMore 为 false 时不挂哨兵", async () => {
    listConversations.mockResolvedValue(
      page([{ id: "1", title: "唯一", updatedAt: "t1" }]),
    );
    renderList(<ConversationList activeId={null} refreshKey={0} />);
    await waitFor(() => expect(screen.getByText("唯一")).toBeInTheDocument());
    expect(
      screen.queryByTestId("conversation-list-sentinel"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "加载更多" }),
    ).not.toBeInTheDocument();
  });

  it("refresh 拉首页失败：连翻页一并停掉，不会在空列表上自动翻出更早的页", async () => {
    listConversations
      .mockResolvedValueOnce(
        page(
          [
            { id: "1", title: "第一条", updatedAt: "t1" },
            { id: "2", title: "第二条", updatedAt: "t2" },
          ],
          true,
        ),
      )
      .mockRejectedValueOnce(new Error("boom"));
    const { rerender } = renderList(
      <ConversationList activeId={null} refreshKey={0} />,
    );
    await waitFor(() => expect(screen.getByText("第二条")).toBeInTheDocument());

    rerender(<ConversationList activeId={null} refreshKey={1} />);
    await waitFor(() =>
      expect(screen.getByText("暂无历史记录")).toBeInTheDocument(),
    );

    // 若失败时只置空列表、留着 hasMore + 陈旧游标，哨兵会在空列表里立刻进视口，
    // 自动用旧游标翻出「更早的一页」，用户看到一份缺了最新一页的历史
    expect(
      screen.queryByTestId("conversation-list-sentinel"),
    ).not.toBeInTheDocument();
    expect(listConversations).toHaveBeenCalledTimes(2);
  });

  it("翻页在途时发生 refresh：陈旧响应整份丢弃，不污染列表也不关死 hasMore", async () => {
    const stale = deferred<ReturnType<typeof page>>();
    listConversations
      .mockResolvedValueOnce(
        page(
          [
            { id: "1", title: "第一条", updatedAt: "t1" },
            { id: "2", title: "第二条", updatedAt: "t2" },
          ],
          true,
        ),
      )
      .mockReturnValueOnce(stale.promise) // 在途的翻页
      .mockResolvedValueOnce(
        page([{ id: "9", title: "刷新后的新会话", updatedAt: "t9" }], true),
      );
    const { rerender } = renderList(
      <ConversationList activeId={null} refreshKey={0} />,
    );
    await waitFor(() => expect(screen.getByText("第二条")).toBeInTheDocument());

    await waitForObserver();
    await act(async () => scrollSentinelIntoView()); // 翻页发出，未回
    rerender(<ConversationList activeId={null} refreshKey={1} />);
    await waitFor(() =>
      expect(screen.getByText("刷新后的新会话")).toBeInTheDocument(),
    );

    // 陈旧响应此刻才落地：既不能把更早的页混进来，也不能把刷新后的 hasMore 关死
    await act(async () => {
      stale.resolve(page([{ id: "3", title: "很早的一条", updatedAt: "t3" }]));
    });
    expect(screen.queryByText("很早的一条")).not.toBeInTheDocument();
    expect(screen.getByTestId("conversation-list-sentinel")).toBeInTheDocument();
  });

  it("refresh 在途时才发起的翻页：refresh 先落地，该响应同样作废", async () => {
    // 与上一条相反的交叠顺序：refresh 请求先发出（代次已自增），用户此刻才滚到底。
    // 只比代次的话，这次 loadMore 拿到的就是 refresh 的新代次，陈旧响应会被照单全收。
    const refresh = deferred<ReturnType<typeof page>>();
    const stale = deferred<ReturnType<typeof page>>();
    listConversations
      .mockResolvedValueOnce(
        page(
          [
            { id: "1", title: "第一条", updatedAt: "t1" },
            { id: "2", title: "第二条", updatedAt: "t2" },
          ],
          true,
        ),
      )
      .mockReturnValueOnce(refresh.promise) // refreshKey=1 的首页，先发出、未回
      .mockReturnValueOnce(stale.promise); // 用旧游标 t2 发出的翻页
    const { rerender } = renderList(
      <ConversationList activeId={null} refreshKey={0} />,
    );
    await waitFor(() => expect(screen.getByText("第二条")).toBeInTheDocument());

    rerender(<ConversationList activeId={null} refreshKey={1} />); // refresh 在途
    await waitForObserver();
    await act(async () => scrollSentinelIntoView()); // 此刻才滚到底
    expect(listConversations).toHaveBeenLastCalledWith({ before: "t2" });

    await act(async () => {
      refresh.resolve(
        page([{ id: "9", title: "刷新后的新会话", updatedAt: "t9" }], true),
      );
    });
    await act(async () => {
      stale.resolve(page([{ id: "3", title: "很早的一条", updatedAt: "t3" }]));
    });

    expect(screen.queryByText("很早的一条")).not.toBeInTheDocument();
    expect(screen.getByText("刷新后的新会话")).toBeInTheDocument();
    // hasMore 没被陈旧响应关死，哨兵还在 → 还能继续往下翻
    expect(screen.getByTestId("conversation-list-sentinel")).toBeInTheDocument();
  });

  it("翻页请求悬挂：超时落到失败态，挂出重试按钮而不是永远转", async () => {
    vi.useFakeTimers();
    try {
      listConversations
        .mockResolvedValueOnce(
          page([{ id: "1", title: "第一条", updatedAt: "t1" }], true),
        )
        .mockReturnValueOnce(new Promise(() => {})); // 永不 settle
      renderList(<ConversationList activeId={null} refreshKey={0} />);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(screen.getByText("第一条")).toBeInTheDocument();
      // 这里不能用 waitForObserver（waitFor + 假时钟会挂死）；
      // 上面 act 内的 advanceTimersByTimeAsync(0) 已确定性地冲掉 effect，直接断言即可
      expect(lastIO()?.disconnected).toBe(false);

      await act(async () => scrollSentinelIntoView());
      expect(
        screen.getByTestId("conversation-list-more-skeleton"),
      ).toBeInTheDocument();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });
      expect(
        screen.getByRole("button", { name: "加载失败，点击重试" }),
      ).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("同一帧内连触发两次只发一次请求（自动加载的重入护栏）", async () => {
    listConversations
      .mockResolvedValueOnce(
        page([{ id: "1", title: "第一条", updatedAt: "t1" }], true),
      )
      .mockResolvedValueOnce(
        page([{ id: "2", title: "第二条", updatedAt: "t2" }], true),
      );
    renderList(<ConversationList activeId={null} refreshKey={0} />);
    await waitFor(() => expect(screen.getByText("第一条")).toBeInTheDocument());

    await waitForObserver();
    await act(async () => scrollSentinelIntoView(2));

    await waitFor(() => expect(screen.getByText("第二条")).toBeInTheDocument());
    // 首屏 1 次 + 翻页 1 次；第二次触发被 loadingRef 挡掉
    expect(listConversations).toHaveBeenCalledTimes(2);
  });

  it("加载失败则停掉自动加载，改挂手动重试；点重试才再发请求", async () => {
    listConversations
      .mockResolvedValueOnce(
        page([{ id: "1", title: "第一条", updatedAt: "t1" }], true),
      )
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce(
        page([{ id: "2", title: "第二条", updatedAt: "t2" }]),
      );
    renderList(<ConversationList activeId={null} refreshKey={0} />);
    await waitFor(() => expect(screen.getByText("第一条")).toBeInTheDocument());

    await waitForObserver();
    await act(async () => scrollSentinelIntoView());

    const retry = await screen.findByRole("button", {
      name: "加载失败，点击重试",
    });
    expect(
      screen.queryByTestId("conversation-list-more-skeleton"),
    ).not.toBeInTheDocument();

    // 失败后 observer 已断开：再"滚到底"不会继续打接口
    await act(async () => scrollSentinelIntoView());
    expect(listConversations).toHaveBeenCalledTimes(2);

    await userEvent.click(retry);
    await waitFor(() => expect(screen.getByText("第二条")).toBeInTheDocument());
    expect(listConversations).toHaveBeenCalledTimes(3);
  });

  it("整页都被去重滤掉时，游标按返回页推进而非原地打转", async () => {
    listConversations
      .mockResolvedValueOnce(
        page(
          [
            { id: "1", title: "第一条", updatedAt: "t1" },
            { id: "2", title: "第二条", updatedAt: "t2" },
          ],
          true,
        ),
      )
      // 整页都是已在列表里的项 → 渲染列表不变；游标必须按本页最后一条 t2b 推进
      .mockResolvedValueOnce(
        page(
          [
            { id: "1", title: "第一条", updatedAt: "t1" },
            { id: "2", title: "第二条", updatedAt: "t2b" },
          ],
          true,
        ),
      )
      .mockResolvedValueOnce(
        page([{ id: "3", title: "第三条", updatedAt: "t3" }]),
      );
    renderList(<ConversationList activeId={null} refreshKey={0} />);
    await waitFor(() => expect(screen.getByText("第二条")).toBeInTheDocument());

    await waitForObserver();
    await act(async () => scrollSentinelIntoView());
    await waitFor(() =>
      expect(listConversations).toHaveBeenLastCalledWith({ before: "t2" }),
    );

    await waitForObserver();
    await act(async () => scrollSentinelIntoView());
    await waitFor(() =>
      expect(listConversations).toHaveBeenLastCalledWith({ before: "t2b" }),
    );
    await waitFor(() => expect(screen.getByText("第三条")).toBeInTheDocument());
  });

  it("删除确认框取消则不删", async () => {
    listConversations.mockResolvedValue(page([
      { id: "1", title: "保留", updatedAt: "u" },
    ]));
    renderList(<ConversationList activeId={null} refreshKey={0} />);
    await waitFor(() => expect(screen.getByText("保留")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "删除会话" }));
    const dialog = screen.getByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "取消" }));

    expect(deleteConversation).not.toHaveBeenCalled();
    expect(screen.getByText("保留")).toBeInTheDocument();
  });
});
