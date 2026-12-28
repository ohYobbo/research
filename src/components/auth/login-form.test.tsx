import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { LoginForm } from "./login-form";

const signInWithPassword = vi.fn();
const replace = vi.fn();
const refresh = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace, refresh, push: vi.fn() }),
}));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({ auth: { signInWithPassword } }),
}));

beforeEach(() => {
  signInWithPassword.mockReset();
  replace.mockReset();
  refresh.mockReset();
});

async function fillAndSubmit() {
  await userEvent.type(screen.getByLabelText("邮箱"), "a@b.com");
  await userEvent.type(screen.getByLabelText("密码"), "secret1");
  await userEvent.click(screen.getByRole("button", { name: "登录" }));
}

describe("LoginForm", () => {
  it("邮箱未验证：显示准确提示并恢复可点击", async () => {
    signInWithPassword.mockResolvedValue({
      error: { code: "email_not_confirmed", message: "Email not confirmed" },
    });
    render(<LoginForm />);
    await fillAndSubmit();
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain("邮箱未验证"),
    );
    expect(screen.getByRole("button")).toBeEnabled();
  });

  it("登录成功：跳转首页且保持登录中状态（不留空窗）", async () => {
    signInWithPassword.mockResolvedValue({ error: null });
    render(<LoginForm />);
    await fillAndSubmit();
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/"));
    expect(refresh).toHaveBeenCalled();
    // 成功后按钮维持"登录中"，不回到可点击态，避免导航空窗
    expect(screen.getByRole("button")).toBeDisabled();
    expect(screen.getByRole("button").textContent).toContain("登录中");
  });
});
