import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MainShell, activeIdFromPath } from "./main-shell";
import { useConversationMeta } from "./conversation-meta-context";

const push = vi.fn();
let pathname = "/";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => pathname,
}));
// 会话项改用 <Link prefetch> 导航：测试里桩成普通 <a>，断言其 href 即可。
vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children?: unknown;
    [key: string]: unknown;
  }) => (
    <a href={href} {...rest}>
      {children as import("react").ReactNode}
    </a>
  ),
}));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({ auth: { signOut: vi.fn() } }),
}));
// 数据层已改分页返回：{items, hasMore}
const page = (items: unknown[]) => ({ items, hasMore: false });
const listConversations = vi.fn().mockResolvedValue(page([]));
vi.mock("@/lib/history/conversations", () => ({
  listConversations: () => listConversations(),
  renameConversation: vi.fn().mockResolvedValue(undefined),
  deleteConversation: vi.fn().mockResolvedValue(undefined),
}));
// ShareButton 依赖的分享数据层：仅面板打开才调用，此处桩掉避免真实模块加载
vi.mock("@/lib/history/shares", () => ({
  createSharedTurn: vi.fn(),
  deleteSharedTurn: vi.fn(),
  listSharedTurns: vi.fn().mockResolvedValue([]),
}));

beforeEach(() => {
  push.mockClear();
  pathname = "/";
  listConversations.mockResolvedValue(page([]));
});

describe("activeIdFromPath", () => {
  it("从 /c/{id} 解析 id，其它路径为 null", () => {
    expect(activeIdFromPath("/c/abc")).toBe("abc");
    expect(activeIdFromPath("/")).toBeNull();
    expect(activeIdFromPath(null)).toBeNull();
  });
});

describe("MainShell", () => {
  it("渲染品牌、退出登录与子内容", () => {
    render(
      <MainShell>
        <div data-testid="child">主区</div>
      </MainShell>,
    );
    expect(screen.getByText("AiHead")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "退出登录" })).toBeInTheDocument();
    expect(screen.getByTestId("child")).toBeInTheDocument();
  });

  it("侧栏入口顺序：社媒热榜在上、AI热点紧随其后", () => {
    render(
      <MainShell>
        <div />
      </MainShell>,
    );
    const hot = screen.getByRole("button", { name: "社媒热榜" });
    const aiHot = screen.getByRole("button", { name: "AI热点" });
    // 两个入口相邻且热榜在前（DOCUMENT_POSITION_FOLLOWING = 4）
    expect(hot.compareDocumentPosition(aiHot) & Node.DOCUMENT_POSITION_FOLLOWING)
      .toBeTruthy();
    expect(hot.nextElementSibling).toBe(aiHot);
  });

  it("子内容登记会话 meta 后顶栏出现「分享」「导出 PDF」按钮（新会话生成后无需刷新即显示）", async () => {
    function MetaSetter() {
      const { setMeta } = useConversationMeta();
      return (
        <button
          type="button"
          onClick={() =>
            setMeta({ id: "c1", turn: { question: "问", answer: "答" } })
          }
        >
          登记meta
        </button>
      );
    }
    render(
      <MainShell>
        <MetaSetter />
      </MainShell>,
    );
    // 新会话首答落库前 meta 为空：顶栏无分享 / 导出按钮
    expect(screen.queryByRole("button", { name: "分享" })).toBeNull();
    expect(screen.queryByRole("button", { name: "导出 PDF" })).toBeNull();
    // 模拟主聊天区首答落库后登记 meta（对应 AiInteraction 的 setMeta）
    await userEvent.click(screen.getByRole("button", { name: "登记meta" }));
    // 顶栏即时出现两个按钮，无需刷新页面
    expect(screen.getByRole("button", { name: "分享" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "导出 PDF" })).toBeInTheDocument();
  });

  it("点新聊天 → router.push('/')", async () => {
    render(
      <MainShell>
        <div />
      </MainShell>,
    );
    await userEvent.click(screen.getByRole("button", { name: "新聊天" }));
    expect(push).toHaveBeenCalledWith("/");
  });

  it("历史会话项是指向 /c/{id} 的链接（prefetch 即时切换）", async () => {
    listConversations.mockResolvedValue(page([
      { id: "c1", title: "旧问", updatedAt: "u" },
    ]));
    render(
      <MainShell>
        <div />
      </MainShell>,
    );
    const link = await screen.findByText("旧问");
    expect(link.closest("a")).toHaveAttribute("href", "/c/c1");
  });

  it("收起 / 展开侧边栏切换", async () => {
    render(
      <MainShell initialCollapsed={false}>
        <div />
      </MainShell>,
    );
    expect(
      screen.getByRole("button", { name: "收起侧边栏" }),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "收起侧边栏" }));
    expect(screen.getByRole("complementary").className).toContain("w-0");
    expect(
      screen.getByRole("button", { name: "展开侧边栏" }),
    ).toBeInTheDocument();
  });

  it("移动端：点汉堡打开抽屉、点遮罩关闭（不影响 collapsed）", async () => {
    const { container } = render(
      <MainShell>
        <div />
      </MainShell>,
    );
    const aside = screen.getByRole("complementary");
    // 初始抽屉关闭：滑出屏幕
    expect(aside.className).toContain("max-md:-translate-x-full");
    // 点汉堡 → 打开抽屉
    await userEvent.click(screen.getByRole("button", { name: "打开菜单" }));
    expect(aside.className).toContain("max-md:translate-x-0");
    // 遮罩此时可见可点
    const backdrop = container.querySelector('[class*="bg-black/40"]');
    expect(backdrop?.className).toContain("opacity-100");
    // 点遮罩 → 关闭抽屉
    await userEvent.click(backdrop as Element);
    expect(aside.className).toContain("max-md:-translate-x-full");
  });

  it("pathname=/c/{id} 时高亮该会话行", async () => {
    pathname = "/c/c1";
    listConversations.mockResolvedValue(page([
      { id: "c1", title: "选中", updatedAt: "u" },
    ]));
    render(
      <MainShell>
        <div />
      </MainShell>,
    );
    await waitFor(() => expect(screen.getByText("选中")).toBeInTheDocument());
    expect(screen.getByText("选中").parentElement?.className).toContain(
      "bg-hairline",
    );
  });

  describe("未登录访问者（受限外壳）", () => {
    it("顶栏只留模式选择 + 登录，无退出登录", () => {
      render(
        <MainShell authed={false}>
          <div />
        </MainShell>,
      );
      expect(screen.getByRole("button", { name: "登录" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "退出登录" })).toBeNull();
    });

    it("点新聊天 → 跳 /login", async () => {
      render(
        <MainShell authed={false}>
          <div />
        </MainShell>,
      );
      await userEvent.click(screen.getByRole("button", { name: "新聊天" }));
      expect(push).toHaveBeenCalledWith("/login");
    });

    it("不渲染历史列表（不拉取 listConversations）", () => {
      listConversations.mockClear().mockResolvedValue(
        page([{ id: "c1", title: "旧问", updatedAt: "u" }]),
      );
      render(
        <MainShell authed={false}>
          <div />
        </MainShell>,
      );
      expect(screen.queryByText("旧问")).toBeNull();
      expect(listConversations).not.toHaveBeenCalled();
    });

    it("不给社媒热榜 / AI热点入口（两个接口都要求登录，给了只会拿到 401）", () => {
      render(
        <MainShell authed={false}>
          <div />
        </MainShell>,
      );
      expect(screen.queryByRole("button", { name: "社媒热榜" })).toBeNull();
      expect(screen.queryByRole("button", { name: "AI热点" })).toBeNull();
    });
  });
});
