# issue #2 — 导出 PDF：与文字同段的行内图片被静默丢弃

> 来源 GitLab issue #2（`ready-for-agent`），经 `/issue-loop` 处理。分支 `feature/v2/issue-2-inline-image`。
> 走 fix-it-twice：**先补复现失败测试（红）→ 再修到绿**。

## 问题 / 根因

`markdown-ir.ts` 的 `blockFromNode` paragraph 分支只在「整段只含图片（imageOnly）」时把图片转 image 块；图文混排段落走 `inlineFromNodes`，而行内 `image` 在其 `switch` 落到 `default: break` → **被忽略、图片丢失**。与该文件别处「特意收全部图片避免丢图」的用心矛盾。IR 无 inline image run（`ir.ts`），故只能以**块级 image** 承载。

实测：`parseMarkdownToIr("图见 ![流程图](/f.png) 所示。")` → 两段纯文字，`/f.png` 丢失。

## 修复

paragraph 分支改为：**按文档顺序把 children 拆成「段落块 / image 块」交替**——遇 image 先 flush 已累积的非图内容为 paragraph（仅在有实质内容时），再产出 image 块；结尾再 flush。

- 保序：文字→图→文字 的先后不乱。
- 不回归 imageOnly：纯图片段（图片间仅空白）里，空白段被 flush 的「实质内容」判据滤掉，仍是「N 张图各一块、无多余空段」。
- 多张行内图都不丢。

## 验收

- [x] 失败测试先红：图文混排段落断言图片保留
- [x] 修复后绿；图文混排图片保留且顺序正确
- [x] 多张行内图不丢；纯图片段与既有 parser 测试不回归（17 用例全绿）
- [x] lint / test（545）/ build 绿

## 对抗式评审（loop-adversary · gate）

Round 1：adversary 独立跑测试/tsc/eslint 确认核心修复正确、不回归，并揪出一条 **major**：
被 `**/*/~~` 强调**包裹的行内图片仍会丢**（同类 bug，根因是顶层 `.some` 检测；`inlineFromNodes`
递归里 image 仍 default 丢弃）。判为 scope 判断题 → 升级用户裁决 → **裁决 defer**：本 MR 只 ship
顶层修复，嵌套情形另开 **issue #3** 跟踪。minor（图片链接内的图，既有行为+有测试）记录不阻断。

## 影响范围

仅 `src/lib/export/markdown-ir.ts` 的 paragraph 分支 + `markdown-ir.test.ts` 新增用例。inline image 仍作独立块（不做行内排版）——在 issue 范围内。
