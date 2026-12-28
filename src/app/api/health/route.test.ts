import { describe, it, expect } from "vitest";
import { GET } from "./route";

describe("GET /api/health", () => {
  it("返回 ok 状态与 ISO 时间戳", async () => {
    const res = GET();
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.status).toBe("ok");
    expect(typeof body.timestamp).toBe("string");
    // 可被 Date 解析
    expect(Number.isNaN(Date.parse(body.timestamp))).toBe(false);
  });
});
