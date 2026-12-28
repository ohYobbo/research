/**
 * 会话路径解析的唯一实现。MainShell（侧栏高亮）与 ActiveConversationProvider
 * （URL 同步副作用）此前各持一份相同正则，改动其一必漂移，收敛到此处。
 */

/** 从 /c/{id} 解析当前会话 id；其它路径（如 /）为 null */
export function activeIdFromPath(pathname: string | null): string | null {
  const m = pathname?.match(/^\/c\/(.+)$/);
  return m ? decodeURIComponent(m[1]) : null;
}
