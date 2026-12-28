import type { ChatMessage } from "@/lib/ai/types";

/**
 * 分享页 <head> 元数据文案（微信/社交平台链接卡片用）。
 *
 * 微信聊天里的卡片由腾讯服务器抓取初始 HTML 生成（不执行 JS）：新版认
 * og:title/og:description，旧版只认 <title>——所以 title 与 og:title 必须
 * 同源同值。素材来自用户输入（提问原文 / 模型回答），这里只做展示层收敛：
 * 压平换行与控制字符、按长度截断；转义由 Next 渲染 meta 时兜底。
 */

const DESC_MAX = 80;

const FALLBACK_DESC = "来自 AiHead 的问答分享";

/** 卡片标题：固定品牌文案（产品决策，不带问题原文；问答内容由 description 承载） */
export const SHARE_META_TITLE = "深入分析 - AiHead";

/** 控制字符（含换行/制表）折叠为空格，连续空白合一 */
function flatten(text: string): string {
  return text
    .replace(/[\u0000-\u001F\u007F]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

/** 卡片摘要：首条非空 assistant 回答压平截断；无回答（如半截分享）回退固定文案 */
export function shareMetaDescription(messages: ChatMessage[]): string {
  const answer = messages.find(
    (m) => m.role === "assistant" && flatten(m.content) !== "",
  );
  return answer ? truncate(flatten(answer.content), DESC_MAX) : FALLBACK_DESC;
}
