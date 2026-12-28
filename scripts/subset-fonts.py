#!/usr/bin/env python3
"""
子集化 Noto Sans SC，供 PDF 导出（@react-pdf/renderer）嵌入中文字体用。

为什么子集化：完整 Noto Sans SC 一档就 ~8-10MB，两档太重。这里裁到
「GB2312 常用汉字（~6.7k 字）+ 全拉丁 + 中西标点/常用符号/圈数字」，
覆盖商业/研究长文几乎全部，入库体积压到几 MB。子集外的极生僻字会缺字。

来源字体（官方，许可 OFL-1.1）：
  https://github.com/google/fonts/raw/main/ofl/notosanssc/NotoSansSC%5Bwght%5D.ttf
  这是含 wght 轴的可变字体，脚本会先 instancer 到 Regular(400)/Bold(700) 两档静态字体，再各自 subset。

依赖：fonttools（构建期工具，不入 package.json）
  pip install --user --break-system-packages fonttools
  # 或 venv：python3 -m venv .venv && .venv/bin/pip install fonttools

用法：
  python3 scripts/subset-fonts.py <NotoSansSC[wght].ttf 源文件路径>

产物：
  src/lib/export/assets/fonts/NotoSansSC-Regular.subset.ttf
  src/lib/export/assets/fonts/NotoSansSC-Bold.subset.ttf
"""
import os
import sys

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(REPO_ROOT, "src", "lib", "export", "assets", "fonts")


def build_charset() -> set[str]:
    """GB2312 常用字 + 拉丁 + 常用标点/符号/圈数字。"""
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
    # 常用 Unicode 区段：通用标点 / 圈数字 / CJK 标点 / 全角形式
    ranges = [
        (0x2000, 0x206F),  # General Punctuation（— “ ” ‘ ’ … • 等）
        (0x2460, 0x24FF),  # Enclosed Alphanumerics（① ② …）
        (0x3000, 0x303F),  # CJK Symbols and Punctuation（、。「」【】 等）
        (0xFF00, 0xFFEF),  # Halfwidth and Fullwidth Forms（！？（） 等）
    ]
    for lo, hi in ranges:
        for cp in range(lo, hi + 1):
            chars.add(chr(cp))
    # 零散常用符号
    for cp in (0x00A0, 0x00B7, 0x00D7, 0x00F7, 0x00B0, 0x2103, 0x00A5,
               0x20AC, 0x2116, 0x00A9, 0x00AE, 0x2122):
        chars.add(chr(cp))
    return chars


def make_subset(src_path: str, weight: int, out_path: str, charset: set[str]) -> None:
    font = TTFont(src_path)
    # 可变字体 → 指定字重的静态字体
    instantiateVariableFont(font, {"wght": weight}, inplace=True)

    options = subset.Options()
    options.flavor = None          # 输出普通 ttf（react-pdf 直接可用）
    options.hinting = False        # 去 hinting 减体积（屏幕/PDF 无需）
    options.desubroutinize = True
    options.glyph_names = False     # 用 post format 3，更小
    options.name_IDs = ["*"]
    options.notdef_outline = True
    options.recalc_bounds = True

    subsetter = subset.Subsetter(options=options)
    subsetter.populate(unicodes=[ord(c) for c in charset])
    subsetter.subset(font)
    font.save(out_path)


def main() -> None:
    if len(sys.argv) < 2:
        sys.exit("用法：python3 scripts/subset-fonts.py <NotoSansSC[wght].ttf 源文件>")
    src = sys.argv[1]
    if not os.path.exists(src):
        sys.exit(f"源字体不存在：{src}")
    os.makedirs(OUT_DIR, exist_ok=True)
    charset = build_charset()
    print(f"字符集大小：{len(charset)}")
    for weight, name in ((400, "Regular"), (700, "Bold")):
        out = os.path.join(OUT_DIR, f"NotoSansSC-{name}.subset.ttf")
        make_subset(src, weight, out, charset)
        size_mb = os.path.getsize(out) / 1024 / 1024
        print(f"  {name}(wght={weight}) → {os.path.relpath(out, REPO_ROOT)}  {size_mb:.2f} MB")


if __name__ == "__main__":
    main()
