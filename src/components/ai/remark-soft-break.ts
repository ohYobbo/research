import { visit } from "unist-util-visit";
import type { Root, Text, Break } from "mdast";

/**
 * 把段落内的「软换行」（单个 \n）转成硬换行（渲染为 <br>）。
 *
 * CommonMark 默认把段落内的单换行当作软换行、渲染成一个空格，于是模型用单换行
 * 分隔的多行内容会在页面上连成一片。最典型的就是回答末尾的「参考来源」——每条来源
 * 各占一行、仅用单换行分隔，结果全挤在同一段里。
 *
 * 本插件在 mdast 阶段把 text 节点里的 \n 拆成 break 节点，效果等价于 remark-breaks，
 * 但不引入新依赖（只用已安装的 unist-util-visit）。
 *
 * 只处理 text 节点：代码块（code）、行内代码（inlineCode）的内容不是 text 子节点，
 * 天然不受影响；表格、列表项等各自成块，通常不含内部 \n，故影响面仅限「段落内单换行」。
 */
export function remarkSoftBreak() {
  return (tree: Root) => {
    visit(tree, "text", (node: Text, index, parent) => {
      if (parent == null || index == null) return;
      if (!node.value.includes("\n")) return;

      const segments = node.value.split(/\r?\n/);
      const replacement: Array<Text | Break> = [];
      segments.forEach((seg, i) => {
        if (i > 0) replacement.push({ type: "break" });
        replacement.push({ type: "text", value: seg });
      });

      parent.children.splice(index, 1, ...replacement);
      // 跳过刚插入的节点，避免重复处理（新 text 节点已不含 \n）
      return index + replacement.length;
    });
  };
}
