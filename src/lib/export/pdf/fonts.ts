/**
 * 注册 PDF 用中文字体：
 *  - 正文/标题：Noto Sans SC 子集（Regular+Bold），scripts/subset-fonts.py 生成。
 *  - 代码块：Sarasa Mono SC 子集（终端网格等宽），scripts/subset-mono-font.py 生成。
 * 见同目录 assets/fonts/NOTICE.md。
 *
 * standalone 打包需在 next.config.ts 的 outputFileTracingIncludes 里显式纳入
 * src/lib/export/assets/fonts/**，否则运行时读不到字体文件。
 */
import path from "node:path";
import * as fontkit from "fontkit";
import { Font } from "@react-pdf/renderer";

/** 正文/标题统一用 Noto Sans SC（覆盖中英，避免跨字体缺字） */
export const FONT_FAMILY = "Noto Sans SC";
/**
 * 代码块用 Sarasa Mono SC（更纱黑体·等距）。选它而非 Noto Sans Mono CJK 的关键：**框线字符
 * （┌─│└ 等）的字宽**。LLM 画 ASCII 框图用的是「终端单元格」模型——ASCII/框线各占 1 格、
 * 中文占 2 格。Sarasa 正是此网格：拉丁/空格/框线 = 500（半宽）、CJK/全角标点 = 1000（全宽 2×）。
 * 而 Noto Sans Mono CJK 把框线做成全宽（1000，与 CJK 同宽），横线 `──` 比其下的 ASCII 文字宽一倍，
 * 方框合不拢、分支错位——这正是之前框图仍乱的根因。见 theme.codeText 与 scripts/subset-mono-font.py。
 */
export const MONO_CJK_FAMILY = "Sarasa Mono SC";
/** 行内代码 `code` 仍用内置等宽字体（拉丁）——行内代码多为拉丁标识符，等宽更像代码。 */
export const MONO_FAMILY = "Courier";

const FONT_DIR = path.join(process.cwd(), "src", "lib", "export", "assets", "fonts");
const REGULAR_TTF = path.join(FONT_DIR, "NotoSansSC-Regular.subset.ttf");
const BOLD_TTF = path.join(FONT_DIR, "NotoSansSC-Bold.subset.ttf");
const MONO_CJK_TTF = path.join(FONT_DIR, "SarasaMonoSC.subset.ttf");

let registered = false;

/** 幂等注册字体；渲染前调用一次 */
export function registerFonts(): void {
  if (registered) return;
  // Noto Sans SC 无真斜体（CJK 字体普遍如此），react-pdf 也不合成 faux italic：
  // 把 italic 变体指向同一批直立字体文件，保证正文里的 *强调* 能解析、不致渲染崩溃
  // （视觉呈直立）。若日后引入真斜体字形，仅需替换下面 italic 两项的 src。
  Font.register({
    family: FONT_FAMILY,
    fonts: [
      { src: REGULAR_TTF, fontWeight: 400, fontStyle: "normal" },
      { src: BOLD_TTF, fontWeight: 700, fontStyle: "normal" },
      { src: REGULAR_TTF, fontWeight: 400, fontStyle: "italic" },
      { src: BOLD_TTF, fontWeight: 700, fontStyle: "italic" },
    ],
  });
  // 代码块等宽 CJK 字体（单档 Regular，TrueType/glyf；react-pdf 可嵌）
  Font.register({ family: MONO_CJK_FAMILY, fonts: [{ src: MONO_CJK_TTF, fontWeight: 400 }] });
  // 不做词内连字符切分（返回整词）。中文断行由渲染层在 CJK 字符间插入零宽空格 U+200B 提供
  // 断点（见 blocks.tsx 的 cjkBreakable）。react-pdf/textkit 对 CJK 支持有限，长中文串换行处
  // 偶有连字符属已知限制。
  Font.registerHyphenationCallback((word) => [word]);
  registered = true;
}

/**
 * 读某字体文件集合的 cmap 并集 + 必需空白符；懒加载 + 缓存。
 * 以「嵌入字体文件本身」为唯一真源——子集若日后重新生成，本集合自动跟随，无需手改范围表。
 * 读取失败返回 null → 上层降级为「不清洗」，绝不让清洗层自己变成新的 500 源。
 */
function loadCmap(files: string[]): Set<number> | null {
  try {
    const set = new Set<number>();
    for (const file of files) {
      const font = fontkit.openSync(file);
      for (const cp of font.characterSet) set.add(cp);
    }
    set.add(0x20); // space
    set.add(0x09); // tab
    set.add(0x0a); // newline
    return set;
  } catch (e) {
    console.error("PDF 字体 cmap 读取失败，跳过字体清洗", e);
    return null;
  }
}

// undefined=尚未加载；Set=cmap；null=读取失败
let bodyCmap: Set<number> | null | undefined; // 正文/标题（Noto Sans SC）
let monoCmap: Set<number> | null | undefined; // 代码块（Sarasa Mono SC）
function supportedCodepoints(mono: boolean): Set<number> | null {
  if (mono) {
    if (monoCmap === undefined) monoCmap = loadCmap([MONO_CJK_TTF]);
    return monoCmap;
  }
  if (bodyCmap === undefined) bodyCmap = loadCmap([REGULAR_TTF, BOLD_TTF]);
  return bodyCmap;
}

/**
 * 保护代码块 / ASCII 框图的**行首缩进**。react-pdf（textkit）把每行行首空白当可折叠空白处理：
 * 渲染成负偏移——首个非空字符一律吸附到代码框内容左边界，行首空格被拽到左侧（甚至裁到页外）。
 * 后果：以空格起头的行（多层框图的跨层连接线、树形图 `    ├──` 这类子节点）丢失缩进、跨层错位；
 * 而以 `│`/`├` 等字符起头的行因缩进在字符之后不受影响——于是同一张图内「有的行缩进、有的行贴边」。
 *
 * 对策：把每行**行首**的空格/制表符换成 U+00A0（NO-BREAK SPACE）。它不被 textkit 当可折叠空白，
 * 按实宽（Sarasa 里 500，与普通空格同宽）落位，缩进得以保留。仅换行首——行内空格照旧（它们本就
 * 正常渲染，且保留超长行在空格处换行的余地）。制表符按 4 空格展开后再转，避免 tab 宽度不确定。
 */
const NBSP = " ";
export function preserveCodeIndent(text: string): string {
  return text
    .split("\n")
    .map((line) => {
      const m = /^[ \t]+/.exec(line);
      if (!m) return line;
      const expanded = m[0].replace(/\t/g, "    ");
      return NBSP.repeat(expanded.length) + line.slice(m[0].length);
    })
    .join("\n");
}

/**
 * 少量「有语义、字体又缺字」的符号 → 子集内可渲染等价物。
 * 仅当该字符不在字体 cmap 时才查表（在则保留原字形）。目的：不把有意义的符号整个删掉——
 * 例如「A↔B」不该变「AB」、对比表里的「✓/✗」不该变空单元格（会语义反转）。
 * 注：→ ← ↑ ↓ √ × ★ 等本就在 GB2312 子集内，直接保留，无需列此表。
 */
const SUBSTITUTIONS: Record<string, string> = {
  // 子集缺字的箭头 → ASCII
  "↔": "<->", // ↔
  "⇐": "<=", // ⇐
  "⇒": "=>", // ⇒
  "⇔": "<=>", // ⇔
  "◀": "<", // ◀
  "◄": "<", // ◄
  "▶": ">", // ▶
  "►": ">", // ►
  // 对钩/叉/勾选框（研究对比表、清单高频）→ 子集内字形，避免删成空单元格致语义反转
  "✓": "√", // ✓ → √（U+221A 在子集内）
  "✔": "√", // ✔
  "✅": "√", // ✅（emoji 版对钩）
  "✗": "×", // ✗ → ×（U+00D7 在子集内）
  "✘": "×", // ✘
  "✕": "×", // ✕
  "❌": "×", // ❌（emoji 版叉）
  "☑": "[√]", // ☑
  "☒": "[×]", // ☒
  "☐": "[ ]", // ☐
  // 项目符号/破折号（多在子集内，作兜底）
  "•": "-", // •
  "▪": "-", // ▪
  "–": "-", // – en dash
  "—": "--", // — em dash
};

/**
 * 代码块（mono）里「即便字体有字形也强制替换成 ASCII」的一小撮符号：**实心三角箭头** ◄ ► ◀ ▶。
 * 它们在框图里当**水平连接线的箭头**用（`A ◄───────► B`），LLM 按终端单元格模型只算 1 格宽；
 * 但 Sarasa（含多数 CJK 等宽体）把这类「几何形状」渲染成**全宽 2 格**——夹在半宽 `─` 之间就把
 * 后面的方框整体右推 1~2 格，破坏对齐。故在 mono 下强制走 SUBSTITUTIONS 换成半宽 `<`/`>`（1 格，
 * 与框线同格），连接线回到网格上。仅限这类「箭头形状」；方向箭头 ↔ → ← 多在行尾散文、非结构连接，
 * 且无干净的 1 格 ASCII 等价，保留原生（见 SUBSTITUTIONS 里它们仍供正文 Noto SC 缺字时兜底）。
 */
const MONO_FORCE_ASCII = new Set([0x25c4, 0x25ba, 0x25c0, 0x25b6]); // ◄ ► ◀ ▶

/**
 * 把一段文本清洗到「PDF 字体能安全渲染」的形态，再交给 @react-pdf。
 *
 * 为什么必须做：字体是 Noto Sans SC 的 GB2312 子集，emoji（含 1️⃣ 这类 键帽序列的
 * U+FE0F/U+20E3 组合码点）、生僻字、部分符号在 cmap 里没有字形。这些码点一旦进入
 * textkit 布局，轻则渲染成 .notdef 且错位与相邻汉字重叠（标题尤为明显），重则让 pdfkit
 * 拿到非有限坐标直接抛错、整个导出 500。清洗后此类字符不再触达布局层。
 *
 * 规则：命中目标字体 cmap → 原样保留；否则查 SUBSTITUTIONS 换 ASCII；再否则丢弃。丢弃后
 * 若产生行首/连续空格则折叠，使「📊 数据」清成「数据」而非「 数据」；但跨 run 边界既有的
 * 空格（如 **加粗** 后的「 后文」）不受影响。
 *
 * @param opts.mono               true=按代码块字体（Sarasa Mono SC）的 cmap 判定（有 ↔ ◄ ► 等），
 *                                默认 false=按正文字体（Noto Sans SC）。选错 cmap 会误删/误留字形。
 * @param opts.collapseWhitespace 默认 true（正文）。代码块 / ASCII 框图传 false——那里空格是
 *                                **对齐语义**，绝不能折叠，只做逐码点保留/替换/丢弃。
 */
export function sanitizeForFont(
  text: string,
  opts: { mono?: boolean; collapseWhitespace?: boolean } = {},
): string {
  if (!text) return text;
  const collapseWhitespace = opts.collapseWhitespace ?? true;
  const mono = opts.mono ?? false;
  const ok = supportedCodepoints(mono);
  if (!ok) return text; // 字体不可读：降级为原样返回（见 supportedCodepoints）
  let out = "";
  let last = ""; // 已输出的最后一个字符：只看它做空白折叠，避免对 out 反复 endsWith 致 O(n²)
  let prevDropped = false; // 上一个码点被丢弃（用于折叠其后紧邻的空白）
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    // 实心三角箭头在 mono 下强制换半宽 ASCII（即便字体有字形），保框图连接线对齐（见 MONO_FORCE_ASCII）
    if (ok.has(cp) && !(mono && MONO_FORCE_ASCII.has(cp))) {
      const isWs = ch === " " || ch === "\t";
      const canCollapse = last === "" || last === " " || last === "\t" || last === "\n";
      if (collapseWhitespace && isWs && prevDropped && canCollapse) {
        // 丢弃字符遗留的行首/重复空白：吞掉（如「📊 数据」→「数据」）
      } else {
        out += ch;
        last = ch;
      }
      prevDropped = false;
      continue;
    }
    const sub = SUBSTITUTIONS[ch];
    if (sub !== undefined) {
      out += sub;
      last = sub[sub.length - 1] ?? last;
      prevDropped = false;
      continue;
    }
    prevDropped = true; // 丢弃（emoji / 生僻字 / 未收录符号 / 变体选择符 / 组合键帽）
  }
  return out;
}
