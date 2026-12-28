// 平台 / 浏览器判定的统一入口。
// 约定（doc/loop-engineering/conventions.md #1）：组件里不要内联 navigator.userAgent /
// navigator.platform 解析，一律走这里，便于集中维护与测试。
// 全部 SSR 安全：服务端（无 navigator）一律返回 false。

function ua(): string {
  return typeof navigator === "undefined" ? "" : navigator.userAgent;
}

/** Safari（含 iOS / iPadOS Safari），排除 Chrome 系（Chrome 的 UA 也含 "Safari"）。 */
export function isWebkitSafari(): boolean {
  const s = ua();
  return /Safari/.test(s) && !/Chrome/.test(s);
}

/** Firefox。 */
export function isFirefox(): boolean {
  return /Firefox/.test(ua());
}

/**
 * macOS。iPadOS 13+ 的 Safari 默认发桌面级 UA（含 "Macintosh"）也会命中——
 * 这是预期的：iPad 同为 WebKit，很多 Mac 上不可靠的能力在 iPad 上同样不可靠。
 */
export function isMacOS(): boolean {
  return /Macintosh|Mac OS X/.test(ua());
}
