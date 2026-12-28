/**
 * RFC 4122 形态的 UUID 校验（大小写不敏感，不细究 version/variant 位）。
 * 路径参数 / 入参先过这层再进 PG：非法值直达 uuid 列会以 22P02 报 500，
 * 实为调用方错误，应 400 让前端修正；RLS 下还能省一次必然空振的查询。
 */
export const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(v: unknown): v is string {
  return typeof v === "string" && UUID_RE.test(v);
}
