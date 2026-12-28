import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// conventions.md #1：平台/浏览器判定统一走 @/lib/env/platform，
// 禁止在别处内联 navigator.userAgent / navigator.platform（直读形态）。
const RESTRICT_NAVIGATOR = {
  selector:
    "MemberExpression[object.name='navigator'][property.name=/^(userAgent|platform)$/]",
  message:
    "平台/浏览器判定统一走 @/lib/env/platform（conventions.md #1），勿直读 navigator.userAgent/platform。",
};

// conventions.md #2：chat completion 统一走 @/lib/ai 的封装，禁止在别处直接调 *.completions.create。
// 只打 chat completion —— 嵌入走 *.embeddings.create，不在此列（无 thinking 参数）。
const RESTRICT_CHAT_COMPLETION = {
  selector:
    "CallExpression[callee.property.name='create'][callee.object.property.name='completions']",
  message:
    "chat completion 统一走 @/lib/ai/deepseek 的 completeDeepSeek / streamDeepSeek（conventions.md #2）：" +
    "直接调 completions.create 会绕过「关 thinking」（不关则 content 恒为空、静默失败）与超时/不重试护栏。",
};

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      "no-restricted-syntax": [
        "error",
        RESTRICT_NAVIGATOR,
        RESTRICT_CHAT_COMPLETION,
      ],
    },
  },
  // src/lib/env 是平台判定的唯一实现处，豁免 #1（仍受 #2 约束）。
  {
    files: ["src/lib/env/**"],
    rules: { "no-restricted-syntax": ["error", RESTRICT_CHAT_COMPLETION] },
  },
  // src/lib/ai 是 LLM 客户端的唯一实现处，豁免 #2（仍受 #1 约束）。
  {
    files: ["src/lib/ai/**"],
    rules: { "no-restricted-syntax": ["error", RESTRICT_NAVIGATOR] },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
