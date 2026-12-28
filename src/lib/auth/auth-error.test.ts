import { describe, it, expect } from "vitest";
import type { AuthError } from "@supabase/supabase-js";
import { authErrorMessage } from "./auth-error";

function err(code: string, message = ""): AuthError {
  return { code, message, name: "AuthApiError", status: 400 } as unknown as AuthError;
}

describe("authErrorMessage", () => {
  it("email_not_confirmed → 邮箱未验证提示", () => {
    expect(authErrorMessage(err("email_not_confirmed"))).toContain("邮箱未验证");
  });

  it("invalid_credentials → 邮箱或密码错误", () => {
    expect(authErrorMessage(err("invalid_credentials"))).toBe("邮箱或密码错误");
  });

  it("无 code 时按 message 文案兜底匹配", () => {
    expect(authErrorMessage(err("", "Email not confirmed"))).toContain(
      "邮箱未验证",
    );
    expect(authErrorMessage(err("", "Invalid login credentials"))).toBe(
      "邮箱或密码错误",
    );
  });

  it("限流 → 操作过于频繁", () => {
    expect(authErrorMessage(err("over_request_rate_limit"))).toContain("频繁");
  });

  it("未知错误 → 通用兜底", () => {
    expect(authErrorMessage(err("weird_unknown"))).toBe("登录失败，请稍后重试");
  });
});
