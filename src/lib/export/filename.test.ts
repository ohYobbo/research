import { describe, it, expect } from "vitest";
import { contentDisposition, dateStamp, exportBaseName } from "./filename";

describe("exportBaseName", () => {
  it("正常问题：压空白并截断到 40 字", () => {
    expect(exportBaseName("  AI  市场研究  ")).toBe("AI市场研究");
    expect(exportBaseName("很长".repeat(30)).length).toBe(40);
  });
  it("去掉文件系统非法字符", () => {
    expect(exportBaseName('报告/2026:v*?"<>|')).toBe("报告2026v");
  });
  it("空/纯空白 → 回退默认名", () => {
    expect(exportBaseName("   ")).toBe("研究报告");
    expect(exportBaseName("")).toBe("研究报告");
  });
  it("截断边界落在代理对上时不切断码点（emoji 保持完整或整体截掉）", () => {
    // 39 个中文 + 😀（2 个 UTF-16 码元），旧实现 slice(0,40) 会留下孤立高代理
    const base = exportBaseName("研".repeat(39) + "😀尾巴");
    // 结果里不得含未配对代理码元
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(base)).toBe(
      false,
    );
    // 且能被 contentDisposition 正常编码而不抛错
    expect(() => contentDisposition(base)).not.toThrow();
  });
});

describe("dateStamp", () => {
  it("补零到 YYYYMMDD", () => {
    expect(dateStamp(new Date(2026, 6, 7))).toBe("20260707");
    expect(dateStamp(new Date(2026, 11, 25))).toBe("20261225");
  });
});

describe("contentDisposition", () => {
  it("中文名走 filename* UTF-8，解码后可还原；并带 ASCII 回退", () => {
    const cd = contentDisposition("研究报告-20260707");
    expect(cd.startsWith("attachment;")).toBe(true);
    const m = cd.match(/filename\*=UTF-8''(.+)$/);
    expect(m).toBeTruthy();
    expect(decodeURIComponent(m![1])).toBe("研究报告-20260707.pdf");
    // ASCII 回退存在且是 .pdf
    expect(cd).toMatch(/filename="[^"]*\.pdf"/);
  });
  it("纯 ASCII 名回退可读", () => {
    expect(contentDisposition("report-1")).toContain('filename="report-1.pdf"');
  });
  it("baseName 含孤立代理码元时不抛错（剔除后再编码）", () => {
    // 尾部孤立高代理：旧实现会让 encodeURIComponent 抛 URIError
    expect(() => contentDisposition("报告\uD83D")).not.toThrow();
    const cd = contentDisposition("报告\uD83D");
    expect(cd).toMatch(/filename\*=UTF-8''/);
    expect(cd.startsWith("attachment;")).toBe(true);
  });
});
