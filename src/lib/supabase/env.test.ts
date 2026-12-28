import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getBrowserSupabasePublicEnv,
  getServerSupabaseAnonKey,
  getServerSupabasePublicEnv,
  getServerSupabaseUrl,
} from "./env";

const URL_KEY = "NEXT_PUBLIC_SUPABASE_URL";
const ANON_KEY = "NEXT_PUBLIC_SUPABASE_ANON_KEY";

describe("Supabase 运行时公开配置读取", () => {
  const prevUrl = process.env[URL_KEY];
  const prevAnon = process.env[ANON_KEY];

  beforeEach(() => {
    delete process.env[URL_KEY];
    delete process.env[ANON_KEY];
    delete window.__SUPABASE_ENV__;
  });

  afterEach(() => {
    if (prevUrl === undefined) delete process.env[URL_KEY];
    else process.env[URL_KEY] = prevUrl;
    if (prevAnon === undefined) delete process.env[ANON_KEY];
    else process.env[ANON_KEY] = prevAnon;
    delete window.__SUPABASE_ENV__;
    vi.unstubAllGlobals();
  });

  it("服务端动态读取运行时环境变量并去除首尾空白", () => {
    process.env[URL_KEY] = "  https://demo.supabase.co  ";
    process.env[ANON_KEY] = " anon-key-123 ";
    expect(getServerSupabaseUrl()).toBe("https://demo.supabase.co");
    expect(getServerSupabaseAnonKey()).toBe("anon-key-123");
    expect(getServerSupabasePublicEnv()).toEqual({
      url: "https://demo.supabase.co",
      anonKey: "anon-key-123",
    });
  });

  it("浏览器端优先使用构建期 env，缺省时回退到 window.__SUPABASE_ENV__", () => {
    window.__SUPABASE_ENV__ = {
      url: "https://runtime.supabase.co",
      anonKey: "runtime-anon-key",
    };
    expect(getBrowserSupabasePublicEnv()).toEqual({
      url: "https://runtime.supabase.co",
      anonKey: "runtime-anon-key",
    });

    process.env[URL_KEY] = "https://build.supabase.co";
    process.env[ANON_KEY] = "build-anon-key";
    expect(getBrowserSupabasePublicEnv()).toEqual({
      url: "https://build.supabase.co",
      anonKey: "build-anon-key",
    });
  });
});
