import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DocumentsPanel } from "./documents-panel";

const listDocuments = vi.fn();
const uploadDocument = vi.fn();
const deleteDocument = vi.fn();
vi.mock("@/lib/documents/client", () => ({
  listDocuments: () => listDocuments(),
  uploadDocument: (f: File) => uploadDocument(f),
  deleteDocument: (id: string) => deleteDocument(id),
}));

beforeEach(() => {
  listDocuments.mockReset().mockResolvedValue([]);
  uploadDocument.mockReset();
  deleteDocument.mockReset().mockResolvedValue(undefined);
});

async function openPanel() {
  await userEvent.click(screen.getByRole("button", { name: "文档" }));
}

describe("DocumentsPanel", () => {
  it("打开面板拉取并渲染文档列表（含不同状态）", async () => {
    listDocuments.mockResolvedValue([
      { id: "d1", title: "季度报告", status: "ready", chunkCount: 4 },
      { id: "d2", title: "处理中文档", status: "processing", chunkCount: 0 },
    ]);
    render(<DocumentsPanel />);
    await openPanel();
    expect(await screen.findByText("季度报告")).toBeInTheDocument();
    expect(screen.getByText("处理中文档")).toBeInTheDocument();
  });

  it("加载中出骨架屏而不是转圈（conventions #3）", async () => {
    // 永不 resolve：把面板钉在加载态
    listDocuments.mockReturnValue(new Promise(() => {}));
    render(<DocumentsPanel />);
    await openPanel();

    expect(await screen.findByTestId("documents-list-skeleton")).toBeInTheDocument();
    // Spinner 带 role="status"，回退成转圈即为回归（上传按钮此刻不在 pending，不会有别的 status）
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("空态提示", async () => {
    render(<DocumentsPanel />);
    await openPanel();
    expect(await screen.findByText(/暂无文档/)).toBeInTheDocument();
  });

  it("选择文件 → 调 uploadDocument 并刷新列表", async () => {
    listDocuments
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { id: "d9", title: "新报告", status: "ready", chunkCount: 5 },
      ]);
    uploadDocument.mockResolvedValue({
      id: "d9",
      title: "新报告",
      status: "ready",
      chunkCount: 5,
    });
    render(<DocumentsPanel />);
    await openPanel();
    await screen.findByText(/暂无文档/);

    const input = screen.getByTestId("doc-file-input");
    const file = new File(["正文内容"], "新报告.txt", { type: "text/plain" });
    await userEvent.upload(input, file);

    await waitFor(() => expect(uploadDocument).toHaveBeenCalled());
    expect((uploadDocument.mock.calls[0][0] as File).name).toBe("新报告.txt");
    expect(await screen.findByText("新报告")).toBeInTheDocument();
  });

  it("上传失败 → 显示错误文案", async () => {
    uploadDocument.mockRejectedValue(new Error("文档超过大小上限"));
    render(<DocumentsPanel />);
    await openPanel();
    await userEvent.upload(
      screen.getByTestId("doc-file-input"),
      new File(["x"], "x.txt"),
    );
    expect(await screen.findByText("文档超过大小上限")).toBeInTheDocument();
  });

  it("删除文档 → 确认后调 deleteDocument 并移除该行", async () => {
    listDocuments.mockResolvedValue([
      { id: "d1", title: "待删", status: "ready", chunkCount: 2 },
    ]);
    render(<DocumentsPanel />);
    await openPanel();
    await screen.findByText("待删");

    await userEvent.click(screen.getByRole("button", { name: "删除文档" }));
    await userEvent.click(screen.getByRole("button", { name: "删除" }));

    await waitFor(() => expect(deleteDocument).toHaveBeenCalledWith("d1"));
    await waitFor(() =>
      expect(screen.queryByText("待删")).not.toBeInTheDocument(),
    );
  });
});
