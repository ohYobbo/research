import type { AuthError } from "@supabase/supabase-js";

/**
 * 把 Supabase 登录错误映射为给用户看的中文文案。
 * 优先按错误码（code）判定；旧版本/特殊场景可能只有 message，故再按 message 文案兜底匹配。
 */
export function authErrorMessage(error: AuthError): string {
  const code = error.code ?? "";
  const message = error.message ?? "";

  if (code === "email_not_confirmed" || /not confirmed/i.test(message)) {
    return "邮箱未验证，请先完成邮箱验证后再登录";
  }
  if (
    code === "invalid_credentials" ||
    /invalid login credentials/i.test(message)
  ) {
    return "邮箱或密码错误";
  }
  if (code.includes("rate_limit") || /rate limit/i.test(message)) {
    return "操作过于频繁，请稍后再试";
  }
  return "登录失败，请稍后重试";
}
