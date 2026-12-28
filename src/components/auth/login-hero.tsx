"use client";

import Image from "next/image";
import { motion } from "motion/react";
import { EASE_OUT_STRONG } from "@/lib/motion";
import logo from "@/assets/logo.png";

/** 三能力文案：取自各运行时 skill 自述（见 doc/plans/v2/登录页重设计.md 定稿表），不在此改写。 */
const CAPABILITIES = [
  {
    no: "01",
    title: "深入研究",
    desc: "纵向追历史，横向比竞品，交汇成全景判断",
  },
  {
    no: "02",
    title: "小红书笔记",
    desc: "热门笔记数据打底，产出可直接发布的文案",
  },
  {
    no: "03",
    title: "公众号长文",
    desc: "按你的风格，把素材写成从头读到尾的长文",
  },
] as const;

/** 容器只负责编排 stagger，子项动画统一在 item 里定义。 */
const container = {
  hidden: {},
  show: { transition: { staggerChildren: 0.07 } },
};

/* 完整 transform 字符串（GPU 档）；reduced-motion 由全局 MotionConfig 去位移、留透明度。 */
const item = {
  hidden: { opacity: 0, transform: "translateY(12px)" },
  show: {
    opacity: 1,
    transform: "translateY(0px)",
    transition: { duration: 0.4, ease: EASE_OUT_STRONG },
  },
};

/**
 * 登录页左栏品牌叙事：品牌行 → 大标题 → 副句 → 三能力列表。
 * 登录页固定 theme-light，logo 黑线描直接可用；纯展示组件，无交互。
 * 移动端整体居中、能力列表压紧凑（行内容仍左对齐——编号列表居中排版难读）。
 */
export function LoginHero() {
  return (
    <motion.div
      variants={container}
      initial="hidden"
      animate="show"
      className="flex w-full max-w-xl flex-col items-center text-center lg:items-start lg:text-left"
    >
      <motion.div variants={item} className="flex items-center gap-2.5">
        <Image
          src={logo}
          alt="AiHead"
          width={32}
          height={32}
          className="brand-logo size-8 shrink-0 object-contain"
        />
        <span className="text-base font-semibold text-ink">AiHead</span>
      </motion.div>

      <motion.h1
        variants={item}
        className="mt-6 text-4xl font-semibold tracking-tight text-ink md:text-5xl lg:text-6xl"
      >
        深入研究，落笔成文
      </motion.h1>

      <motion.p variants={item} className="mt-4 text-lg text-steel">
        研究沉为判断，判断写成内容。
      </motion.p>

      <ul className="mt-8 w-full border-t border-hairline lg:mt-10">
        {CAPABILITIES.map((cap) => (
          <motion.li
            key={cap.no}
            variants={item}
            className="flex items-baseline gap-3 border-b border-hairline py-2.5 text-left lg:gap-4 lg:py-4"
          >
            <span className="text-xs font-medium text-steel lg:text-sm">
              {cap.no}
            </span>
            <div className="min-w-0">
              <div className="text-sm font-semibold text-ink lg:text-base">
                {cap.title}
              </div>
              <div className="mt-0.5 text-xs text-steel lg:mt-1 lg:text-sm">
                {cap.desc}
              </div>
            </div>
          </motion.li>
        ))}
      </ul>
    </motion.div>
  );
}
