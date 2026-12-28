import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AttachMenu } from "./attach-menu";

describe("AttachMenu", () => {
  it("点 + 打开菜单，含「文件上传」项", async () => {
    render(<AttachMenu onPickFile={() => {}} />);
    await userEvent.click(screen.getByRole("button", { name: "添加内容" }));
    expect(screen.getByRole("menuitem", { name: "文件上传" })).toBeInTheDocument();
  });

  it("选定文件 → onPickFile 回传该文件", async () => {
    const onPickFile = vi.fn();
    render(<AttachMenu onPickFile={onPickFile} />);
    const file = new File(["正文"], "报告.txt", { type: "text/plain" });
    await userEvent.upload(screen.getByTestId("attach-file-input"), file);
    expect(onPickFile).toHaveBeenCalledTimes(1);
    expect((onPickFile.mock.calls[0][0] as File).name).toBe("报告.txt");
  });

  it("disabled 时按钮禁用", () => {
    render(<AttachMenu onPickFile={() => {}} disabled />);
    expect(screen.getByRole("button", { name: "添加内容" })).toBeDisabled();
  });
});
