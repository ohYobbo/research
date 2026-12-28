import { visit } from "unist-util-visit";
import type { Root, Code } from "mdast";

/**
 * 复刻 streamdown 内建默认 remark 插件 codeMeta 的行为：把代码围栏的 meta
 * （语言后面那段，如 ```ts title="x" 里的 `title="x"`）写进 code 节点的
 * data.hProperties.metastring，供代码渲染器读取（streamdown 用它解析
 * startLine= / noLineNumbers 等指令）。
 *
 * 为什么需要它：StreamingMarkdown 给 <Streamdown> 传了自定义 remarkPlugins，
 * 而 streamdown 一旦收到 remarkPlugins 就会**整体替换**自己的默认列表
 * （默认是 [remark-gfm, codeMeta] 两个）。我们已显式补回 remark-gfm，这里再补回
 * codeMeta，确保「默认集不被削减」——传出的 remarkPlugins 恒等于
 * streamdown 默认集 + 我们新增的软换行插件，不丢任何默认能力。
 *
 * 实现与 streamdown 内部等价，且幂等：即便未来 streamdown 版本仍自带 codeMeta，
 * 重复写入相同 metastring 也无副作用。
 */
export function remarkCodeMeta() {
  return (tree: Root) => {
    visit(tree, "code", (node: Code) => {
      if (!node.meta) return;
      const data = (node.data ?? (node.data = {})) as {
        hProperties?: Record<string, unknown>;
      };
      data.hProperties = { ...data.hProperties, metastring: node.meta };
    });
  };
}
