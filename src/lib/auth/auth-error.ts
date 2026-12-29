export interface AuthLikeError {
  code?: string;
  message?: string;
}

/**
 * 把 Firebase Auth 错误映射为给用户看的中文文案。
 */
export function authErrorMessage(error: unknown): string {
  const err = (error && typeof error === "object" ? error : {}) as AuthLikeError;
  const code = typeof err.code === "string" ? err.code : "";
  const message =
    typeof err.message === "string"
      ? err.message
      : error instanceof Error
        ? error.message
        : "";

  if (
    code === "auth/invalid-credential" ||
    code === "auth/wrong-password" ||
    code === "auth/user-not-found" ||
    code === "auth/invalid-email"
  ) {
    return "邮箱或密码错误";
  }
  if (code === "auth/email-already-in-use") {
    return "该邮箱已被注册，请直接登录";
  }
  if (code === "auth/weak-password") {
    return "密码强度不足，请至少输入 6 位字符";
  }
  if (code === "auth/too-many-requests" || /too many/i.test(message)) {
    return "操作过于频繁，请稍后再试";
  }
  if (code === "auth/user-disabled") {
    return "该账号已被停用";
  }
  if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") {
    return "已取消 Google 登录";
  }
  if (code === "auth/popup-blocked") {
    return "浏览器拦截了登录弹窗，请允许弹窗或在新标签页打开后重试";
  }
  if (code === "auth/unauthorized-domain") {
    return "当前域名尚未完成登录授权，请稍后刷新重试";
  }
  if (code === "auth/operation-not-allowed") {
    return "该登录方式尚未启用，请联系管理员";
  }
  if (code === "auth/network-request-failed") {
    return "网络连接失败，请检查网络后重试";
  }
  if (code === "auth/missing-client-config" || code === "auth/invalid-api-key") {
    return "登录服务配置异常，请联系管理员";
  }
  if (code === "auth/session-failed" && message) {
    return message;
  }
  return "登录失败，请稍后重试";
}

export function isPopupFallbackError(error: unknown): boolean {
  const code =
    error && typeof error === "object" && "code" in error
      ? String((error as { code?: unknown }).code ?? "")
      : "";
  return (
    code === "auth/popup-blocked" ||
    code === "auth/popup-closed-by-user" ||
    code === "auth/cancelled-popup-request" ||
    code === "auth/unauthorized-domain"
  );
}
