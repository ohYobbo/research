import { describe, it, expect } from "vitest";
import {
  findExtractor,
  extractDocument,
  SUPPORTED_EXTENSIONS,
  ExtractError,
} from "./index";

describe("extract 注册表", () => {
  it("findExtractor 按扩展名分发到对应抽取器", () => {
    expect(findExtractor("a.txt")?.kind).toBe("text");
    expect(findExtractor("a.md")?.kind).toBe("text");
    expect(findExtractor("a.docx")?.kind).toBe("anydoc");
    expect(findExtractor("a.xlsx")?.kind).toBe("anydoc");
    expect(findExtractor("a.pptx")?.kind).toBe("anydoc");
    expect(findExtractor("a.pdf")?.kind).toBe("anydoc");
    expect(findExtractor("a.csv")?.kind).toBe("anydoc");
  });

  it("不支持的扩展名返回 null", () => {
    expect(findExtractor("a.png")).toBeNull();
    expect(findExtractor("noext")).toBeNull();
  });

  it("extractDocument 对不支持类型抛 ExtractError", async () => {
    await expect(extractDocument("a.png", Buffer.from("x"))).rejects.toThrow(
      ExtractError,
    );
    await expect(extractDocument("a.png", Buffer.from("x"))).rejects.toThrow(
      /不支持/,
    );
  });

  it("extractDocument 分派到 text 抽取器", async () => {
    const r = await extractDocument("a.txt", Buffer.from("hi", "utf8"));
    expect(r.text).toBe("hi");
    expect(r.format).toBe("txt");
  });

  it("SUPPORTED_EXTENSIONS 覆盖七类扩展", () => {
    expect([...SUPPORTED_EXTENSIONS].sort()).toEqual(
      [".txt", ".md", ".docx", ".xlsx", ".pptx", ".pdf", ".csv"].sort(),
    );
  });
});
