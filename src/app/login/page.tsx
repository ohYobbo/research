"use client";

import { useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import { LoginForm } from "@/components/auth/login-form";
import { LoginHero } from "@/components/auth/login-hero";
import { RegisterForm } from "@/components/auth/register-form";
import Particles from "@/components/ui/Particles/Particles";
import BorderGlow from "@/components/ui/BorderGlow/BorderGlow";

type Tab = "login" | "register";

export default function LoginPage() {
  const [tab, setTab] = useState<Tab>("login");

  return (
    <main className="theme-light relative w-full overflow-hidden bg-canvas px-6">
      {/* theme-light：登录页固定浅色，不随全局深色翻转（见 globals.css .theme-light 作用域说明）。
          bg-canvas：登录页自己铺白底（.theme-light 内 canvas=白），深色模式下不再透出 body 的深色底。
          背景：纯色底 + react-bits 粒子，仅 /login 路由加载。
          hover 跟随的 mousemove 监听挂在 window 上（见 Particles.tsx），全视口生效，
          故背景容器保持 pointer-events-none，纯装饰、不干扰任何交互。 */}
      <div className="pointer-events-none absolute inset-0">
        <Particles
          className=""
          particleColors={["#5f5f5f", "#a8aab2"]}
          particleCount={200}
          particleSpread={10}
          speed={0.1}
          particleBaseSize={100}
          alphaParticles
          moveParticlesOnHover
          particleHoverFactor={2}
        />
      </div>

      {/* 内容层：桌面左右分栏（左叙事、右登录卡），移动端纵排（hero 在卡片上方）。
          min-h-screen 是下限而非钉死高度——内容超一屏时 main 自增、body 滚动，
          外层 overflow-hidden 只裁背景不裁内容。 */}
      <div className="relative z-10 mx-auto flex min-h-screen w-full max-w-6xl flex-col items-center justify-center gap-10 py-12 lg:flex-row lg:gap-20">
        <LoginHero />

        {/* 卡片整体入场：与左栏 stagger 并行进场（节奏目检后再定是否加 delay） */}
        <motion.div
          initial={{ opacity: 0, y: 32 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, ease: "easeOut" as const }}
          className="w-full max-w-sm shrink-0"
        >
          {/* 白色磨砂卡片 + react-bits BorderGlow 黑灰光晕描边：
            - 卡片维持浅色主题（白底黑字），不加 dark 类。
            - BorderGlow 自带边框/圆角/阴影，故移除原 div 的 border/shadow，padding 下沉到内层。
            - 适配白卡的黑灰光晕：glowBlendMode 改 multiply（原版 plus-lighter 在白底上发暗光会失效），
              glowColor 用深灰、colors 用灰阶；borderColor 用 hairline 灰描边（原版白/15% 在白卡不可见）。
            - 不做入场动画，仅鼠标靠近边缘时跟随发光；backgroundColor 半透明 + backdrop-blur-md 保留磨砂质感。 */}
          <BorderGlow
            className="backdrop-blur-md"
            borderRadius={16}
            backgroundColor="rgba(255, 255, 255, 0.9)"
            borderColor="#e5e7eb"
            glowBlendMode="multiply"
            glowColor="0 0 35"
            glowIntensity={0.9}
            colors={["#3f3f46", "#71717a", "#a1a1aa"]}
            fillOpacity={0.35}
          >
            <div className="p-8">
              {/* 标题区域：切换 tab 时直接替换文案，不做进出场动画 */}
              <div className="mb-8 text-center">
                <h1 className="text-2xl font-semibold tracking-tight text-ink">
                  {tab === "login" ? "欢迎回来" : "创建账号"}
                </h1>
                <p className="mt-1.5 text-sm text-steel">
                  {tab === "login"
                    ? "使用邮箱密码或 Google 账号登录"
                    : "注册或直接用 Google 账号开始使用"}
                </p>
              </div>

              {/* Tab 切换器：pill-tab 规范（激活态黑底白字） */}
              <div className="mb-6 flex gap-2">
                {(["login", "register"] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setTab(t)}
                    className="pressable relative flex-1 rounded-full py-2 text-sm font-semibold"
                  >
                    {tab === t && (
                      <motion.span
                        layoutId="tab-pill"
                        className="absolute inset-0 rounded-full bg-ink"
                        transition={{
                          type: "spring",
                          stiffness: 400,
                          damping: 30,
                        }}
                      />
                    )}
                    <span
                      className={`relative z-10 transition-colors duration-150 ${
                        tab === t ? "text-canvas" : "text-steel"
                      }`}
                    >
                      {t === "login" ? "登录" : "注册"}
                    </span>
                  </button>
                ))}
              </div>

              {/* 表单区域：固定最小高度，避免切换时卡片跳动 */}
              <div className="min-h-[280px]">
                <AnimatePresence mode="wait">
                  <motion.div
                    key={tab}
                    initial={{ opacity: 0, x: tab === "login" ? -16 : 16 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: tab === "login" ? 16 : -16 }}
                    transition={{ duration: 0.25, ease: "easeOut" as const }}
                  >
                    {tab === "login" ? (
                      <LoginForm />
                    ) : (
                      <RegisterForm onSuccess={() => setTab("login")} />
                    )}
                  </motion.div>
                </AnimatePresence>
              </div>
            </div>
          </BorderGlow>
        </motion.div>
      </div>
    </main>
  );
}
