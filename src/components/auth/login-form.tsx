"use client";

import { useId, useState } from "react";
import { motion } from "motion/react";
import { useRouter } from "next/navigation";
import { signInWithEmail } from "@/lib/firebase/client";
import { authErrorMessage } from "@/lib/auth/auth-error";
import { Spinner } from "@/components/ui/spinner";
import { GoogleSignInButton } from "./google-signin-button";

const fieldVariants = {
  hidden: { opacity: 0, y: 12 },
  visible: (i: number) => ({
    opacity: 1,
    y: 0,
    transition: { delay: i * 0.08, duration: 0.3, ease: "easeOut" as const },
  }),
};

export function LoginForm() {
  const router = useRouter();
  const emailId = useId();
  const passwordId = useId();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const canSubmit = email.trim().length > 0 && password.length > 0 && !pending;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    setError(null);
    setPending(true);
    try {
      await signInWithEmail(email.trim(), password);
      // 成功：保持"登录中"状态直到页面切换、本组件卸载。
      router.replace("/");
      router.refresh();
    } catch (err) {
      setError(authErrorMessage(err));
      setPending(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="flex w-full flex-col gap-4">
      <motion.div
        className="flex flex-col gap-1.5"
        variants={fieldVariants}
        initial="hidden"
        animate="visible"
        custom={0}
      >
        <label htmlFor={emailId} className="text-sm font-medium text-charcoal">
          邮箱
        </label>
        <input
          id={emailId}
          type="email"
          autoComplete="email"
          value={email}
          disabled={pending}
          onChange={(e) => setEmail(e.target.value)}
          className="w-full rounded-xl border border-hairline bg-canvas px-4 py-2.5 text-base text-ink outline-none transition-colors placeholder:text-placeholder focus:border-ink disabled:opacity-60"
          placeholder="请输入邮箱"
        />
      </motion.div>

      <motion.div
        className="flex flex-col gap-1.5"
        variants={fieldVariants}
        initial="hidden"
        animate="visible"
        custom={1}
      >
        <label htmlFor={passwordId} className="text-sm font-medium text-charcoal">
          密码
        </label>
        <input
          id={passwordId}
          type="password"
          autoComplete="current-password"
          value={password}
          disabled={pending}
          onChange={(e) => setPassword(e.target.value)}
          className="w-full rounded-xl border border-hairline bg-canvas px-4 py-2.5 text-base text-ink outline-none transition-colors placeholder:text-placeholder focus:border-ink disabled:opacity-60"
          placeholder="请输入密码"
        />
      </motion.div>

      {error && (
        <motion.p
          role="alert"
          className="text-sm text-danger"
          initial={{ opacity: 0, x: -8 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.2 }}
        >
          {error}
        </motion.p>
      )}

      <motion.button
        type="submit"
        disabled={!canSubmit}
        className="mt-2 w-full rounded-full bg-ink py-3 text-sm font-semibold text-canvas transition-colors disabled:bg-hairline disabled:text-placeholder"
        variants={fieldVariants}
        initial="hidden"
        animate="visible"
        custom={2}
        whileTap={canSubmit ? { scale: 0.98 } : undefined}
      >
        {pending ? <Spinner label="登录中" /> : "登录"}
      </motion.button>

      <div className="my-1 flex items-center gap-3 text-xs text-placeholder">
        <span className="h-px flex-1 bg-hairline" />
        <span>或</span>
        <span className="h-px flex-1 bg-hairline" />
      </div>

      <GoogleSignInButton disabled={pending} onError={setError} />
    </form>
  );
}
