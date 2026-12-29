import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { LoginForm } from "./login-form";

const signInWithEmail = vi.fn();
const signInWithGoogle = vi.fn();
const replace = vi.fn();
const refresh = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace, refresh, push: vi.fn() }),
}));
vi.mock("@/lib/firebase/client", () => ({
  signInWithEmail: (...args: unknown[]) => signInWithEmail(...args),
  signInWithGoogle: (...args: unknown[]) => signInWithGoogle(...args),
}));

beforeEach(() => {
  signInWithEmail.mockReset();
  signInWithGoogle.mockReset();
  replace.mockReset();
  refresh.mockReset();
});

async function fillAndSubmit() {
  await userEvent.type(screen.getByLabelText("邮箱"), "a@b.com");
  await userEvent.type(screen.getByLabelText("密码"), "secret1");
  await userEvent.click(screen.getByRole("button", { name: "登录" }));
}

describe("LoginForm", () => {
  it("凭证错误：显示中文错误提示并恢复可点击", async () => {
    signInWithEmail.mockRejectedValue({
      code: "auth/invalid-credential",
      message: "Firebase: Error (auth/invalid-credential).",
    });
    render(<LoginForm />);
    await fillAndSubmit();
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe("邮箱或密码错误"),
    );
    expect(screen.getByRole("button", { name: "登录" })).toBeEnabled();
  });

  it("登录成功：跳转首页且保持登录中状态", async () => {
    signInWithEmail.mockResolvedValue({ user: { uid: "u1" } });
    render(<LoginForm />);
    await fillAndSubmit();
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/"));
    expect(refresh).toHaveBeenCalled();
    const submitBtn = screen.getByRole("button", { name: /登录中/ });
    expect(submitBtn).toBeDisabled();
  });

  it("支持 Google 一键登录", async () => {
    signInWithGoogle.mockResolvedValue({ user: { uid: "u2" } });
    render(<LoginForm />);
    await userEvent.click(screen.getByRole("button", { name: /Google/ }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/"));
    expect(signInWithGoogle).toHaveBeenCalledTimes(1);
  });
});
