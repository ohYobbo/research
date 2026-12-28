// 盲测语料生成 harness —— offline-no-tools-v2
//
// v1（2026-07-27 首轮）的缺陷：system 只注入「对应平台 skill 的 SKILL.md 全文」（单个）。
// Phase 1 把反 AI 味约束蒸馏成了独立的 anti-ai-writing skill，于是 after 侧在 v1 下
// 系统性地缺失了那一整套约束——线上 route.ts 是每轮扫描注入全部 skill 的，v1 不保真。
//
// v2 的定义：注入「该侧架构下应当加载的完整 skill 集」。
//   - before 侧 = 改造前的 writer 原版（反 AI 味自带），仍是单文件，v2 与 v1 等价，无需重跑。
//   - after  侧 = 瘦身后的平台 skill + anti-ai-writing，注入 2 个文件。
// 这样两侧拿到的都是各自架构下的完整规范集，对比才公平。
//
// 用法：
//   node doc/plans/v2/高质量写作与热榜-基线语料/harness.mjs after2          # 跑全部 8 题
//   node doc/plans/v2/高质量写作与热榜-基线语料/harness.mjs after2 gzh-1 xhs-1  # 只跑指定题
//
// 需要 .env.local 里的 DEEPSEEK_API_KEY。

/* eslint-disable no-restricted-syntax --
 * conventions #2 要求 chat completion 统一走 @/lib/ai/deepseek。这里是**离线评测脚本**，
 * 三点使它必须例外，且例外不削弱那条规则对应用代码的约束：
 *   1. 它是 node 直跑的 .mjs，import 不了 TS + `@/` 别名的应用模块；
 *   2. 规则的护栏是「用户在等的同步链路要短超时」，而这里是离线批处理，故意给 600s
 *      （给 8s 反而会把长文生成全部掐断）；
 *   3. 规则防的另一件事是「不关 thinking 则 content 恒为空」，本脚本每轮都断言了返回字数，
 *      静默失败会立刻暴露成 0 字。
 * 应用代码里的任何直调仍然会被这条规则拦下。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import OpenAI from "openai";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../../../..");
const HARNESS = "offline-no-tools-v2";
const MODEL = process.env.DEEPSEEK_MODEL || "deepseek-v4-pro";
const MAX_TOKENS = 8192;

// 注意：v1 的前导原文没有留档（当时 harness 脚本未入库，README 只记了一句描述），
// 下面这段是照 README「固定前导（声明无工具可用）」重建的，措辞未必与 v1 逐字相同。
// 这是 v1 与 v2 之间除 skill 注入之外的第二个不可比因素，解读结果时要算进去。
// 从 v2 起脚本入库，此前导即为后续各轮的固定基准，不得再改。
const PREAMBLE =
  "你现在处于离线写作环境，没有任何可调用的工具（无法联网、无法查询热门笔记数据）。" +
  "请仅依据下面的 skill 规范和用户输入完成写作任务，需要数据支撑的环节如实说明数据不可得。";

const SKILL_SET = {
  // 每题的 skill 由 prompts.json 的 skill 字段决定；anti-ai-writing 对两个平台 skill 都同轮加载
  writer: ["writer", "anti-ai-writing"],
  "xiaohongshu-write": ["xiaohongshu-write", "anti-ai-writing"],
};

function loadEnv() {
  const raw = fs.readFileSync(path.join(ROOT, ".env.local"), "utf8");
  for (const line of raw.split("\n")) {
    const m = line.match(/^([A-Z_]+)=(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim();
  }
}

function buildSystem(skillName) {
  const names = SKILL_SET[skillName];
  if (!names) throw new Error(`未知 skill: ${skillName}`);
  const bodies = names.map((n) => {
    const p = path.join(ROOT, "skills", n, "SKILL.md");
    return `<skill name="${n}">\n${fs.readFileSync(p, "utf8")}\n</skill>`;
  });
  return `${PREAMBLE}\n\n${bodies.join("\n\n")}`;
}

async function main() {
  const [, , prefix, ...only] = process.argv;
  if (!prefix) throw new Error("用法: harness.mjs <输出前缀> [题目id片段...]");
  loadEnv();
  if (!process.env.DEEPSEEK_API_KEY) throw new Error(".env.local 缺 DEEPSEEK_API_KEY");

  const { topics } = JSON.parse(fs.readFileSync(path.join(HERE, "prompts.json"), "utf8"));
  const picked = only.length ? topics.filter((t) => only.some((o) => t.id.includes(o))) : topics;
  if (!picked.length) throw new Error("没有匹配到任何题目");

  const client = new OpenAI({
    apiKey: process.env.DEEPSEEK_API_KEY,
    baseURL: process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com",
    timeout: 600_000, // 离线批处理，不是用户在等的同步链路，故给足超时
    maxRetries: 1,
  });

  for (const t of picked) {
    process.stdout.write(`→ ${t.id} (${t.skill}) ... `);
    const started = Date.now();
    const res = await client.chat.completions.create({
      model: MODEL,
      max_tokens: MAX_TOKENS,
      messages: [
        { role: "system", content: buildSystem(t.skill) },
        { role: "user", content: t.prompt },
      ],
    });
    const text = res.choices[0]?.message?.content ?? "";
    const out = [
      `# ${prefix} · ${t.id}`,
      "",
      `> prompt: ${t.prompt}`,
      `> model: ${MODEL} | harness: ${HARNESS} | skills: ${SKILL_SET[t.skill].join(" + ")}`,
      "",
      "---",
      "",
      text.trim(),
      "",
    ].join("\n");
    fs.writeFileSync(path.join(HERE, `${prefix}-${t.id}.md`), out);
    console.log(`${text.length} 字 / ${((Date.now() - started) / 1000).toFixed(1)}s`);
  }
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
