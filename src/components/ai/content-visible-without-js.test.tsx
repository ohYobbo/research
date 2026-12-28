import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AnswerBlock } from "./answer-block";
import { QuestionHeader } from "./question-header";
import { TurnPager } from "./turn-pager";

/**
 * issue #5：低版本 iOS（微信）分享内容完全不显示。
 *
 * 根因：问答正文路径上的 motion.div 写了 initial={{ opacity: 0 }}，SSR 出来就是
 * style="opacity:0"，靠客户端 JS（Framer Motion）动画到 1 才可见。旧 iOS(<16.4)
 * 首屏包内 lookbehind 正则解析报错、hydration 夭折 → opacity:0 永不还原 → 正文永久隐藏。
 *
 * 约束（本测试守护）：内容组件的**服务端首屏 markup 不得把正文藏在 opacity:0 之后**——
 * 入场动效必须 CSS 驱动、静止态即可见，才能在 JS 不跑时依然显示内容。
 */

// 命中 opacity:0 / opacity: 0，但放行 opacity:0.5、--x-opacity:0.06 之类（0 后跟 . 或数字不算）
const HIDDEN_BY_OPACITY = /opacity:\s*0(?![.\d])/;

describe("内容在无 JS 时仍可见（issue #5）", () => {
  it("AnswerBlock 服务端首屏不把回答正文藏在 opacity:0 之后", () => {
    const html = renderToStaticMarkup(
      <AnswerBlock text="这是回答正文" streaming={false} />,
    );
    expect(html).toContain("这是回答正文");
    expect(html).not.toMatch(HIDDEN_BY_OPACITY);
  });

  it("QuestionHeader 服务端首屏不把提问藏在 opacity:0 之后", () => {
    const html = renderToStaticMarkup(<QuestionHeader text="这是提问" />);
    expect(html).toContain("这是提问");
    expect(html).not.toMatch(HIDDEN_BY_OPACITY);
  });

  it("TurnPager 服务端首屏不把整轮内容藏在 opacity:0 之后", () => {
    const html = renderToStaticMarkup(
      <TurnPager
        index={0}
        count={1}
        canPage={false}
        onPrev={() => {}}
        onNext={() => {}}
      >
        <div>轮内容</div>
      </TurnPager>,
    );
    expect(html).toContain("轮内容");
    expect(html).not.toMatch(HIDDEN_BY_OPACITY);
  });
});
