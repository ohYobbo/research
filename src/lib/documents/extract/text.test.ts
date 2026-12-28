import { describe, it, expect } from "vitest";
import { textExtractor, looksGarbled } from "./text";

const NUL = String.fromCharCode(0);
const FFFD = String.fromCharCode(0xfffd);

describe("looksGarbled", () => {
  it("正常中英文文本不判乱码", () => {
    expect(looksGarbled("你好 hello world 123")).toBe(false);
  });
  it("含 NUL 判乱码", () => {
    expect(looksGarbled(`abc${NUL}def`)).toBe(true);
  });
  it("替换字符占比超 1% 判乱码", () => {
    expect(looksGarbled(`${FFFD}${FFFD}ab`)).toBe(true); // 50%
  });
  it("空串不判乱码", () => {
    expect(looksGarbled("")).toBe(false);
  });
});

describe("textExtractor", () => {
  it("match .txt / .md（大小写不敏感）", () => {
    expect(textExtractor.match("a.txt")).toBe(true);
    expect(textExtractor.match("A.MD")).toBe(true);
    expect(textExtractor.match("a.pdf")).toBe(false);
  });
  it("抽取 txt 保留原文并标记格式", async () => {
    const r = await textExtractor.extract(Buffer.from("正文内容", "utf8"), "a.txt");
    expect(r.format).toBe("txt");
    expect(r.text).toBe("正文内容");
    expect(r.warnings).toEqual([]);
  });
  it("md 扩展名标记为 md", async () => {
    const r = await textExtractor.extract(Buffer.from("# 标题", "utf8"), "a.md");
    expect(r.format).toBe("md");
  });
  it("空内容报错", async () => {
    await expect(
      textExtractor.extract(Buffer.from("   ", "utf8"), "a.txt"),
    ).rejects.toThrow(/为空/);
  });
  it("非 UTF-8 字节序列（乱码）报错", async () => {
    const bad = Buffer.from([0xff, 0xfe, 0xfd, 0xfc, 0xfb]);
    await expect(textExtractor.extract(bad, "a.txt")).rejects.toThrow(/UTF-8|乱码/);
  });
});
