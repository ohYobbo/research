# 字体来源与许可

本目录下的字体子集供 PDF 导出嵌入用，均为 **SIL Open Font License 1.1**（https://openfontlicense.org/）。
OFL 允许在此类嵌入 / 重分发场景下使用与再分发，需保留本许可与版权声明。

## 正文/标题：`NotoSansSC-*.subset.ttf`（**Noto Sans SC** 子集）

- **原字体**：Noto Sans SC（可变字体 `NotoSansSC[wght].ttf`）
- **来源**：https://github.com/google/fonts/tree/main/ofl/notosanssc
- **版权**：Copyright 2014-2021 Adobe (http://www.adobe.com/), with Reserved Font Name 'Source'. Noto is a trademark of Google LLC.
- **子集化方式**：`scripts/subset-fonts.py`（instancer 到 Regular/Bold + pyftsubset 裁到 GB2312 常用字 + 拉丁 + 常用标点/符号）。

## 代码块：`SarasaMonoSC.subset.ttf`（**Sarasa Mono SC / 更纱黑体·等距 SC** 子集）

- **原字体**：Sarasa Mono SC（`SarasaMonoSC-Regular.ttf`，Iosevka 半宽拉丁 + Source Han 全宽 CJK 的终端网格等宽体）
- **来源**：https://github.com/be5invis/Sarasa-Gothic/releases （`SarasaMonoSC-TTF-Unhinted-<ver>.7z`，解包后取 Regular）
- **版权**：Copyright 2018-2024 Belleve Invis; 内含 Iosevka（© Belleve Invis）与 Source Han Sans（© 2014-2021 Adobe, RFN 'Source'）。
- **子集化方式**：`scripts/subset-mono-font.py`（pyftsubset 裁到 GB2312 + 拉丁 + 框线/方块/几何/箭头/标点，并丢弃 GSUB/GPOS/竖排等表）。
- **用途 / 为何是它**：代码块里的中文代码与 ASCII 树形图/框图按「终端单元格」模型对齐——ASCII/框线各 1 格、中文 2 格。
  Sarasa 正是此网格（框线=拉丁=半宽 500、CJK=全宽 1000）；Noto Sans Mono CJK 把框线做成全宽，横线比 ASCII 宽一倍、方框错位，故弃用。

要扩字集或换字体，改对应脚本重跑即可。
