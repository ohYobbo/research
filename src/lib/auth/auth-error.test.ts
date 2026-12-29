import { describe, it, expect } from "vitest";
import { authErrorMessage, isPopupFallbackError } from "./auth-error";

describe("authErrorMessage", () => {
  it("invalid-credential / wrong-password / user-not-found → 邮箱或密码错误", () => {
    expect(authErrorMessage({ code: "auth/invalid-credential" })).toBe("邮箱或密码错误");
    expect(authErrorMessage({ code: "auth/wrong-password" })).toBe("邮箱或密码错误");
    expect(authErrorMessage({ code: "auth/user-not-found" })).toBe("邮箱或密码错误");
  });

  it("email-already-in-use → 已注册提示", () => {
    expect(authErrorMessage({ code: "auth/email-already-in-use" })).toContain("已被注册");
  });

  it("too-many-requests → 操作过于频繁", () => {
    expect(authErrorMessage({ code: "auth/too-many-requests" })).toContain("频繁");
  });

  it("popup-blocked → 弹窗拦截提示且触发 fallback", () => {
    const err = { code: "auth/popup-blocked" };
    expect(authErrorMessage(err)).toContain("弹窗");
    expect(isPopupFallbackError(err)).toBe(true);
  });

  it("配置缺失或服务端会话创建失败 → 返回明确提示", () => {
    expect(authErrorMessage({ code: "auth/missing-client-config" })).toContain("配置异常");
    expect(
      authErrorMessage({ code: "auth/session-failed", message: "登录凭证无效或已过期，请重试" }),
    ).toBe("登录凭证无效或已过期，请重试");
  });

  it("未知错误 → 通用兜底", () => {
    expect(authErrorMessage({ code: "auth/unknown-weird" })).toBe("登录失败，请稍后重试");
    expect(isPopupFallbackError({ code: "auth/unknown-weird" })).toBe(false);
  });
});
