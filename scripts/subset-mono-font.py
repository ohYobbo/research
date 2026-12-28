#!/usr/bin/env python3
"""
子集化 Sarasa Mono SC（更纱黑体·等距 SC），供 PDF 导出（@react-pdf/renderer）里**代码块**嵌入
等宽中文字体用。

为什么是它、而不是 Noto Sans Mono CJK：关键在**框线字符（┌─│└ 等）的字宽**。LLM 画 ASCII 框图
用的是「终端单元格」模型——ASCII/框线各占 1 格、中文占 2 格。要在 PDF 里还原，字体必须同一网格：

    拉丁 / 空格 / 框线 = 半宽（500）        中文 / 全角标点 = 全宽（1000，2×）

Sarasa 正是此网格（Iosevka 半宽拉丁 + Source Han 全宽 CJK，框线随 Iosevka 走半宽）。而
Noto Sans Mono CJK 把框线做成**全宽**（与 CJK 同宽），横线 `──` 比其下的 ASCII 文字宽一倍，
方框合不拢、分支错位——这正是换 Noto Mono 后框图仍乱的根因。见 src/lib/export/pdf/fonts.ts。

（另一处 react-pdf 层面的坑：行首空白会被折叠成负偏移，靠 fonts.ts 的 preserveCodeIndent 把行首
空格换成 U+00A0 兜住，与本字体无关。）

为什么子集化：完整 Sarasa Mono SC 一档就 ~14MB。这里裁到「GB2312 常用汉字 + 全拉丁 + 框线/方块/
几何/箭头/中西标点/圈数字」，覆盖研究长文代码块与框图，体积压到 ~2MB。子集外字符由运行期
sanitizeForFont（对齐代码块字体 cmap）替换或丢弃，不会渲染成杂散字形。

同时**丢弃 OpenType 布局（GSUB/GPOS/GDEF）、竖排（vhea/vmtx/VORG）、gasp 等表**：代码块无需
字形整形/连字，且 Sarasa 的这些表较富，fontkit（react-pdf 嵌字用的解析器）会在其上抛
「Not a fixed size」导致导出崩溃。只保留水平排版必需的 cmap/glyf/loca/hmtx/head/hhea/maxp/name/
post/OS2，既避坑又更小。

来源字体（官方，许可 OFL-1.1）：
  https://github.com/be5invis/Sarasa-Gothic/releases  →  SarasaMonoSC-TTF-Unhinted-<ver>.7z
  解包（.7z，可用 py7zr）后取其中 SarasaMonoSC-Regular.ttf。TrueType/glyf（非 CFF），
  @react-pdf/renderer 可嵌入并渲染。

依赖：fonttools（构建期工具，不入 package.json）
  pip install --user --break-system-packages fonttools

用法：
  python3 scripts/subset-mono-font.py <SarasaMonoSC-Regular.ttf 源文件路径>

产物：
  src/lib/export/assets/fonts/SarasaMonoSC.subset.ttf
"""
import os
import sys

from fontTools import subset
from fontTools.ttLib import TTFont

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(REPO_ROOT, "src", "lib", "export", "assets", "fonts")
OUT_PATH = os.path.join(OUT_DIR, "SarasaMonoSC.subset.ttf")

# 非水平排版必需、且会绊倒 fontkit / 徒增体积的表：一律丢弃
DROP_TABLES = ["GSUB", "GPOS", "GDEF", "gasp", "VORG", "vhea", "vmtx"]


def build_charset() -> set[str]:
    """GB2312 常用字 + 拉丁 + 框线/方块/几何/箭头/标点/圈数字（代码块与框图所需）。"""
    chars: set[str] = set()
    # ASCII 可打印
    for cp in range(0x20, 0x7F):
        chars.add(chr(cp))
    # GB2312 全量（含一二级汉字 + 图形符号）
    for hi in range(0xA1, 0xF8):
        for lo in range(0xA1, 0xFF):
            try:
                chars.add(bytes([hi, lo]).decode("gb2312"))
            except UnicodeDecodeError:
                pass
    # 代码块/框图所需的符号区段
    ranges = [
        (0x2000, 0x206F),  # General Punctuation（含 U+2007 等及各类空格）
        (0x2190, 0x21FF),  # Arrows（← → ↔ ⇒ 等，框图连接线）
        (0x2460, 0x24FF),  # Enclosed Alphanumerics（① ②）
        (0x2500, 0x257F),  # Box Drawing（┌ ─ │ └ ├ ┼ 等，框图主力）
        (0x2580, 0x259F),  # Block Elements（░ ▒ █ 等）
        (0x25A0, 0x25FF),  # Geometric Shapes（■ ● ▶ ◄ ► 等，框图连接箭头）
        (0x2600, 0x26FF),  # Miscellaneous Symbols（部分）
        (0x3000, 0x303F),  # CJK Symbols and Punctuation（、。「」【】）
        (0xFF00, 0xFFEF),  # Halfwidth and Fullwidth Forms（！？（） 等）
    ]
    for lo, hi in ranges:
        for cp in range(lo, hi + 1):
            chars.add(chr(cp))
    # 零散常用符号（含 U+00A0 NO-BREAK SPACE：preserveCodeIndent 用它兜行首缩进）
    for cp in (0x00A0, 0x00B7, 0x00D7, 0x00F7, 0x00B0, 0x2103, 0x00A5,
               0x20AC, 0x2116, 0x00A9, 0x00AE, 0x2122, 0x221A):
        chars.add(chr(cp))
    return chars


def main() -> None:
    if len(sys.argv) < 2:
        sys.exit("用法：python3 scripts/subset-mono-font.py <SarasaMonoSC-Regular.ttf 源文件>")
    src = sys.argv[1]
    if not os.path.exists(src):
        sys.exit(f"源字体不存在：{src}")
    os.makedirs(OUT_DIR, exist_ok=True)
    charset = build_charset()
    print(f"字符集大小：{len(charset)}")

    font = TTFont(src)
    options = subset.Options()
    options.flavor = None           # 输出普通 ttf（TrueType/glyf，react-pdf 可嵌）
    options.hinting = False         # 去 hinting 减体积
    options.desubroutinize = True
    options.glyph_names = False     # post format 3，更小
    options.name_IDs = ["*"]
    options.notdef_outline = True
    options.recalc_bounds = True
    options.layout_features = []    # 代码块无需字形整形/连字
    options.drop_tables = list(options.drop_tables) + DROP_TABLES

    subsetter = subset.Subsetter(options=options)
    subsetter.populate(unicodes=[ord(c) for c in charset])
    subsetter.subset(font)
    font.save(OUT_PATH)
    size_mb = os.path.getsize(OUT_PATH) / 1024 / 1024
    print(f"  → {os.path.relpath(OUT_PATH, REPO_ROOT)}  {size_mb:.2f} MB")
    print(f"  保留表：{sorted(font.keys())}")


if __name__ == "__main__":
    main()
