import { describe, it, expect } from "vitest";
import { SHARE_META_TITLE, shareMetaDescription } from "./share-meta";
import type { ChatMessage } from "@/lib/ai/types";

describe("SHARE_META_TITLE", () => {
  it("固定品牌文案（产品决策，防误改回归）", () => {
    expect(SHARE_META_TITLE).toBe("深入分析 - AiHead");
  });
});

describe("shareMetaDescription 的压平", () => {
  it("换行/制表/控制字符压平为单空格", () => {
    expect(
      shareMetaDescription([
        { role: "assistant", content: "多行\n回答\t带\u0000控制字符" },
      ]),
    ).toBe("多行 回答 带 控制字符");
  });
});

describe("shareMetaDescription", () => {
  const user: ChatMessage = { role: "user", content: "问题" };

  it("取首条非空 assistant 回答并压平截断", () => {
    const messages: ChatMessage[] = [
      user,
      { role: "assistant", content: "第一行\n第二行" },
    ];
    expect(shareMetaDescription(messages)).toBe("第一行 第二行");
  });

  it("跳过空白 assistant，取后面的非空回答", () => {
    const messages: ChatMessage[] = [
      user,
      { role: "assistant", content: " \n " },
      { role: "assistant", content: "有效回答" },
    ];
    expect(shareMetaDescription(messages)).toBe("有效回答");
  });

  it("超长回答截断到 80 字并带省略号", () => {
    const messages: ChatMessage[] = [
      user,
      { role: "assistant", content: "答".repeat(120) },
    ];
    expect(shareMetaDescription(messages)).toBe(`${"答".repeat(79)}…`);
  });

  it("无 assistant 回答回退固定文案", () => {
    expect(shareMetaDescription([user])).toBe("来自 AiHead 的问答分享");
    expect(shareMetaDescription([])).toBe("来自 AiHead 的问答分享");
  });
});
