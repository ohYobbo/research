import { describe, it, expect } from "vitest";
import type { Root, Code } from "mdast";
import { remarkCodeMeta } from "./remark-code-meta";

function codeNode(meta: string | null | undefined): Code {
  return { type: "code", lang: "ts", meta: meta ?? null, value: "const a = 1" };
}

function run(node: Code): Code {
  const tree: Root = { type: "root", children: [node] };
  remarkCodeMeta()(tree);
  return tree.children[0] as Code;
}

describe("remarkCodeMeta", () => {
  it("把围栏 meta 写进 data.hProperties.metastring", () => {
    const out = run(codeNode('title="foo.py"'));
    expect(
      (out.data as { hProperties?: Record<string, unknown> })?.hProperties
        ?.metastring,
    ).toBe('title="foo.py"');
  });

  it("无 meta 时不写 hProperties", () => {
    const out = run(codeNode(null));
    expect(out.data?.hProperties).toBeUndefined();
  });

  it("保留已有 hProperties 其它字段", () => {
    const node = codeNode("noLineNumbers");
    node.data = { hProperties: { className: ["language-ts"] } };
    const out = run(node);
    const h = (out.data as { hProperties?: Record<string, unknown> })
      ?.hProperties;
    expect(h?.className).toEqual(["language-ts"]);
    expect(h?.metastring).toBe("noLineNumbers");
  });
});
