// @vitest-environment node
// 本模块是 server-only 的（浏览器里调用要抛），必须在无 window 的环境下测；
// 项目默认 jsdom 环境自带 window，会让每条用例都撞上那道断言。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const createClientMock = vi.hoisted(() => vi.fn(() => ({ from: vi.fn() })));
vi.mock("@supabase/supabase-js", () => ({ createClient: createClientMock }));

import {
  getServiceRoleClient,
  isServiceRoleConfigured,
  resetServiceRoleClientForTest,
} from "./admin";

const URL_KEY = "NEXT_PUBLIC_SUPABASE_URL";
const ROLE_KEY = "SUPABASE_SERVICE_ROLE_KEY";

describe("service-role 客户端", () => {
  beforeEach(() => {
    resetServiceRoleClientForTest();
    createClientMock.mockClear();
    process.env[URL_KEY] = "https://proj.supabase.co";
    process.env[ROLE_KEY] = "service-role-secret";
  });
  afterEach(() => {
    delete process.env[ROLE_KEY];
    resetServiceRoleClientForTest();
  });

  it("未配置 service-role key 时返回 null（调用方降级为只读，而不是崩掉）", () => {
    delete process.env[ROLE_KEY];
    expect(isServiceRoleConfigured()).toBe(false);
    expect(getServiceRoleClient()).toBeNull();
    expect(createClientMock).not.toHaveBeenCalled();
  });

  it("空白串视为未配置", () => {
    process.env[ROLE_KEY] = "   ";
    expect(isServiceRoleConfigured()).toBe(false);
    expect(getServiceRoleClient()).toBeNull();
  });

  it("配置齐备时建客户端，且关掉会话持久化与自动续期", () => {
    expect(isServiceRoleConfigured()).toBe(true);
    expect(getServiceRoleClient()).not.toBeNull();
    expect(createClientMock).toHaveBeenCalledWith(
      "https://proj.supabase.co",
      "service-role-secret",
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
  });

  it("同进程内复用同一实例（不每次新建连接）", () => {
    const a = getServiceRoleClient();
    const b = getServiceRoleClient();
    expect(a).toBe(b);
    expect(createClientMock).toHaveBeenCalledTimes(1);
  });

  it("在浏览器环境里调用直接抛——误 import 进客户端要变成可见崩溃，而不是静默泄密", () => {
    vi.stubGlobal("window", {});
    try {
      expect(() => getServiceRoleClient()).toThrow("service-role 客户端只能在服务端使用");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
