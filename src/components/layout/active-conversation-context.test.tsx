import { describe, it, expect, vi, beforeEach } from "vitest";
import { useEffect } from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  ActiveConversationProvider,
  useActiveConversation,
} from "./active-conversation-context";

// usePathname 是 provider 的 URL 真相源；按 renderHarness 的入参设置，避免误触发视图重置。
const { push, nav } = vi.hoisted(() => ({
  push: vi.fn(),
  nav: { pathname: "/" },
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
  usePathname: () => nav.pathname,
}));

const getConversation = vi.fn().mockResolvedValue(null);
vi.mock("@/lib/history/conversations", () => ({
  getConversation: (...a: unknown[]) => getConversation(...a),
}));

beforeEach(() => {
  push.mockClear();
  getConversation.mockReset().mockResolvedValue(null);
  nav.pathname = "/";
  window.history.replaceState(null, "", "/");
});

/**
 * 测试消费者：模拟 ChatView 挂载——可选登记 surface、用 seed 初始化视图。
 * 暴露当前视图 id 与「新会话」按钮，用于断言 newConversation 行为。
 */
function Harness({ surface, seedId }: { surface: boolean; seedId?: string }) {
  const { view, setSurfaceActive, initView, newConversation } =
    useActiveConversation();
  useEffect(() => {
    if (surface) setSurfaceActive(true);
    initView(seedId ? { id: seedId, messages: [] } : undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div>
      <span data-testid="view-id">{view?.id ?? "null"}</span>
      <button onClick={newConversation}>新会话</button>
    </div>
  );
}

function renderHarness(props: { surface: boolean; seedId?: string }) {
  // 自有会话内容面 URL 与 seed 对齐，provider 的 URL 同步副作用才不会误重置视图
  nav.pathname = props.seedId ? `/c/${props.seedId}` : "/";
  window.history.replaceState(null, "", nav.pathname);
  return render(
    <ActiveConversationProvider>
      <Harness {...props} />
    </ActiveConversationProvider>,
  );
}

describe("ActiveConversationProvider.newConversation", () => {
  it("会话面上：从某会话点新会话 → pushState 回 / 且视图归空态，不走 router.push", async () => {
    renderHarness({ surface: true, seedId: "c1" });
    expect(screen.getByTestId("view-id").textContent).toBe("c1");

    await userEvent.click(screen.getByRole("button", { name: "新会话" }));

    expect(window.location.pathname).toBe("/");
    expect(screen.getByTestId("view-id").textContent).toBe("null");
    expect(push).not.toHaveBeenCalled();
  });

  it("不在会话面（无 ChatView 挂载）：点新会话 → 回退真实导航 router.push('/')", async () => {
    renderHarness({ surface: false, seedId: "c1" });
    await userEvent.click(screen.getByRole("button", { name: "新会话" }));
    expect(push).toHaveBeenCalledWith("/");
  });

  it("已在新会话空态：点新会话为 no-op（不 push、URL 不变）", async () => {
    renderHarness({ surface: true });
    expect(screen.getByTestId("view-id").textContent).toBe("null");

    await userEvent.click(screen.getByRole("button", { name: "新会话" }));

    expect(push).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe("/");
    expect(screen.getByTestId("view-id").textContent).toBe("null");
  });

  // 回归：刚新建并首存的会话，key 仍是字面量 "new"（attachSavedId 刻意保留，避免重挂丢回答）。
  // 此前点新会话复用 initView 的固定 "new" → key 没变 → AiInteraction 不 remount → 旧问答残留、
  // 表现为「点新聊天不跳转」。修复后重置须发全新 key。
  it("刚首存的会话（key 仍为 new）点新会话 → key 换新以强制 remount，视图归空态", async () => {
    function SavedHarness() {
      const {
        view,
        setSurfaceActive,
        initView,
        attachSavedId,
        newConversation,
      } = useActiveConversation();
      useEffect(() => {
        setSurfaceActive(true);
        initView(undefined); // 全新会话空态：key = "new"
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, []);
      return (
        <div>
          <span data-testid="view-id">{view?.id ?? "null"}</span>
          <span data-testid="view-key">{view?.key ?? ""}</span>
          <button onClick={() => attachSavedId("c1", view?.key ?? "")}>
            首存
          </button>
          <button onClick={newConversation}>新会话</button>
        </div>
      );
    }
    render(
      <ActiveConversationProvider>
        <SavedHarness />
      </ActiveConversationProvider>,
    );

    // 首存：id 对齐 c1，但 key 刻意保留 "new"（不重挂、保住刚生成的回答）
    await userEvent.click(screen.getByRole("button", { name: "首存" }));
    expect(screen.getByTestId("view-id").textContent).toBe("c1");
    expect(screen.getByTestId("view-key").textContent).toBe("new");

    // 再点新会话：key 必须变（否则 AiInteraction 不 remount、旧问答残留 = 原 bug）
    await userEvent.click(screen.getByRole("button", { name: "新会话" }));
    expect(screen.getByTestId("view-id").textContent).toBe("null");
    expect(screen.getByTestId("view-key").textContent).not.toBe("new");
    expect(window.location.pathname).toBe("/");
    expect(push).not.toHaveBeenCalled();
  });
});

describe("ActiveConversationProvider.newConversation 内容感知重置", () => {
  // 模拟 OwnedChatView：initView 空态后，用 setHasContent 登记「是否有内容」取值器。
  function ContentHarness({ hasContent }: { hasContent: boolean }) {
    const {
      view,
      setSurfaceActive,
      initView,
      setHasContent,
      newConversation,
      attachSavedId,
    } = useActiveConversation();
    useEffect(() => {
      setSurfaceActive(true);
      initView(undefined); // 新会话空态：id=null，key="new"
      setHasContent(() => hasContent);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return (
      <div>
        <span data-testid="view-id">{view?.id ?? "null"}</span>
        <span data-testid="view-key">{view?.key ?? ""}</span>
        <button onClick={newConversation}>新会话</button>
        {/* 模拟旧实例（挂载时 key="new"）迟到触发的首存回调 */}
        <button onClick={() => attachSavedId("late", "new")}>迟到存档</button>
      </div>
    );
  }

  it("有内容但未落库（id=null，如首答流式中/落库失败）：点新会话立即重置换新 key，不 no-op", async () => {
    render(
      <ActiveConversationProvider>
        <ContentHarness hasContent={true} />
      </ActiveConversationProvider>,
    );
    expect(screen.getByTestId("view-key").textContent).toBe("new");

    await userEvent.click(screen.getByRole("button", { name: "新会话" }));
    // 有内容 → 不当空态 no-op：换全新 key 强制 remount 清屏，视图归空、URL 留在 /
    expect(screen.getByTestId("view-key").textContent).not.toBe("new");
    expect(screen.getByTestId("view-id").textContent).toBe("null");
    expect(window.location.pathname).toBe("/");
    expect(push).not.toHaveBeenCalled();
  });

  it("无内容（纯空白）：点新会话 no-op，key 不变（不 remount，保住输入草稿）", async () => {
    render(
      <ActiveConversationProvider>
        <ContentHarness hasContent={false} />
      </ActiveConversationProvider>,
    );
    expect(screen.getByTestId("view-key").textContent).toBe("new");

    await userEvent.click(screen.getByRole("button", { name: "新会话" }));
    // 无内容 → no-op：key 不变（不重挂、保草稿）、不 push
    expect(screen.getByTestId("view-key").textContent).toBe("new");
    expect(screen.getByTestId("view-id").textContent).toBe("null");
    expect(push).not.toHaveBeenCalled();
  });

  it("重置后旧实例迟到的存档不劫持新空视图（originKey 不匹配则忽略）", async () => {
    render(
      <ActiveConversationProvider>
        <ContentHarness hasContent={true} />
      </ActiveConversationProvider>,
    );
    // 有内容 → 点新会话重置到全新 key（id 仍 null）
    await userEvent.click(screen.getByRole("button", { name: "新会话" }));
    const keyAfterReset = screen.getByTestId("view-key").textContent;
    expect(keyAfterReset).not.toBe("new");

    // 旧实例（originKey="new"）迟到落库回调：当前 key 已是 new-N，应被忽略，不改 id / 不改 URL
    await userEvent.click(screen.getByRole("button", { name: "迟到存档" }));
    expect(screen.getByTestId("view-id").textContent).toBe("null");
    expect(screen.getByTestId("view-key").textContent).toBe(keyAfterReset);
    expect(window.location.pathname).toBe("/");
  });
});

/**
 * 消费者：模拟「已有会话续问落库后回写缓存 → 切走 → 切回」的链路。
 * 「回写」按钮等价于 OwnedChatView.handleSaved 里的 updateCache 调用。
 */
function CacheHarness() {
  const { view, setSurfaceActive, initView, openConversation, updateCache } =
    useActiveConversation();
  useEffect(() => {
    setSurfaceActive(true);
    initView({ id: "c1", messages: [{ role: "user", content: "旧问" }] });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div>
      <span data-testid="view-id">{view?.id ?? "null"}</span>
      <span data-testid="last-msg">
        {view?.seed?.messages[view.seed.messages.length - 1]?.content ?? ""}
      </span>
      <button
        onClick={() =>
          updateCache("c1", [
            { role: "user", content: "旧问" },
            { role: "assistant", content: "新答" },
          ])
        }
      >
        回写
      </button>
      <button onClick={() => openConversation("c2")}>去c2</button>
      <button onClick={() => openConversation("c1")}>回c1</button>
    </div>
  );
}

describe("ActiveConversationProvider.setBeforeSwitch", () => {
  function SwitchHarness({ hook }: { hook: () => void }) {
    const {
      view,
      setSurfaceActive,
      initView,
      openConversation,
      newConversation,
      setBeforeSwitch,
    } = useActiveConversation();
    useEffect(() => {
      setSurfaceActive(true);
      initView({ id: "c1", messages: [] });
      setBeforeSwitch(hook); // 模拟 AiInteraction 流式期间登记 stop
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return (
      <div>
        <span data-testid="view-id">{view?.id ?? "null"}</span>
        <button onClick={() => openConversation("c2")}>去c2</button>
        <button onClick={newConversation}>新会话</button>
      </div>
    );
  }

  function renderSwitch(hook: () => void) {
    nav.pathname = "/c/c1";
    window.history.replaceState(null, "", "/c/c1");
    return render(
      <ActiveConversationProvider>
        <SwitchHarness hook={hook} />
      </ActiveConversationProvider>,
    );
  }

  it("切会话前调用登记的收尾钩子，且调用后即注销（只触发一次）", async () => {
    const hook = vi.fn();
    getConversation.mockResolvedValue({ id: "c2", title: "B", messages: [] });
    renderSwitch(hook);

    await userEvent.click(screen.getByRole("button", { name: "去c2" }));
    expect(hook).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(screen.getByTestId("view-id").textContent).toBe("c2"),
    );

    // 收尾后钩子已注销：再切换不重复触发（真实场景由新一轮流式重新登记）
    await userEvent.click(screen.getByRole("button", { name: "新会话" }));
    expect(hook).toHaveBeenCalledTimes(1);
  });

  it("新会话前同样调用收尾钩子", async () => {
    const hook = vi.fn();
    renderSwitch(hook);
    await userEvent.click(screen.getByRole("button", { name: "新会话" }));
    expect(hook).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("view-id").textContent).toBe("null");
  });
});

describe("ActiveConversationProvider.updateCache", () => {
  it("续问落库回写缓存后：切走再切回渲染最新一轮，且不重新取数", async () => {
    nav.pathname = "/c/c1";
    window.history.replaceState(null, "", "/c/c1");
    getConversation.mockResolvedValue({ id: "c2", title: "B", messages: [] });
    render(
      <ActiveConversationProvider>
        <CacheHarness />
      </ActiveConversationProvider>,
    );
    expect(screen.getByTestId("last-msg").textContent).toBe("旧问");

    await userEvent.click(screen.getByRole("button", { name: "回写" }));
    await userEvent.click(screen.getByRole("button", { name: "去c2" }));
    await waitFor(() =>
      expect(screen.getByTestId("view-id").textContent).toBe("c2"),
    );

    await userEvent.click(screen.getByRole("button", { name: "回c1" }));
    expect(screen.getByTestId("view-id").textContent).toBe("c1");
    // 修复点：此前缓存只在 load/initView 写入，切回会渲染缺了最新一轮的过期快照
    expect(screen.getByTestId("last-msg").textContent).toBe("新答");
    // c1 命中缓存不再取数：getConversation 仅为 c2 调用过一次
    expect(getConversation).toHaveBeenCalledTimes(1);
    expect(getConversation).toHaveBeenCalledWith("c2");
  });
});
