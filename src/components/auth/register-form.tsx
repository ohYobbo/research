"use client";

import { useId, useState } from "react";
import { motion } from "motion/react";
import { useRouter } from "next/navigation";
import { registerWithEmail } from "@/lib/firebase/client";
import { authErrorMessage } from "@/lib/auth/auth-error";
import { GoogleSignInButton } from "./google-signin-button";

const fieldVariants = {
  hidden: { opacity: 0, y: 12 },
  visible: (i: number) => ({
    opacity: 1,
    y: 0,
    transition: { delay: i * 0.08, duration: 0.3, ease: "easeOut" as const },
  }),
};

export function RegisterForm({ onSuccess }: { onSuccess?: () => void }) {
  const router = useRouter();
  const emailId = useId();
  const passwordId = useId();
  const confirmId = useId();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [success] = useState(false);
  const [emailTouched, setEmailTouched] = useState(false);

  const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  const passwordValid = password.length >= 6;
  const confirmValid = confirm.length > 0 && confirm === password;
  const canSubmit = emailValid && passwordValid && confirmValid && !pending;

  // 实时内联校验文案：满足触发条件才显示对应字段提示
  const emailError =
    emailTouched && !emailValid
      ? email.trim() === ""
        ? "请输入邮箱"
        : "请输入有效的邮箱地址"
      : null;
  // 密码不足 6 位（已开始输入时）即时标红
  const passwordTooShort = password.length > 0 && !passwordValid;
  // 确认密码与密码不一致（已开始输入时）即时提示
  const confirmError =
    confirm.length > 0 && confirm !== password
      ? "两次输入的密码不一致"
      : null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    setError(null);
    setPending(true);
    try {
      await registerWithEmail(email.trim(), password);
      router.replace("/");
      router.refresh();
    } catch (err) {
      setError(authErrorMessage(err));
      setPending(false);
    }
  }

  if (success) {
    return (
      <motion.div
        className="flex flex-col items-center gap-4 py-4 text-center"
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.3 }}
      >
        <motion.div
          className="flex h-12 w-12 items-center justify-center rounded-full bg-brand/10"
          initial={{ scale: 0 }}
          animate={{ scale: 1 }}
          transition={{ type: "spring", stiffness: 300, damping: 20, delay: 0.1 }}
        >
          <svg
            viewBox="0 0 24 24"
            className="h-6 w-6 text-brand-text"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M20 6L9 17l-5-5" />
          </svg>
        </motion.div>
        <p className="text-sm text-steel">注册成功，请前往邮箱完成验证后登录。</p>
        {onSuccess && (
          <button
            type="button"
            onClick={onSuccess}
            className="pressable rounded-full border border-hairline px-4 py-1.5 text-sm font-medium text-ink transition-colors hover:border-ink"
          >
            去登录
          </button>
        )}
      </motion.div>
    );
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
          aria-invalid={!!emailError}
          onBlur={() => setEmailTouched(true)}
          onChange={(e) => setEmail(e.target.value)}
          className="w-full rounded-xl border border-hairline bg-canvas px-4 py-2.5 text-base text-ink outline-none transition-colors placeholder:text-placeholder focus:border-ink disabled:opacity-60"
          placeholder="请输入邮箱"
        />
        {emailError && (
          <p role="alert" className="text-xs text-danger">
            {emailError}
          </p>
        )}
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
          autoComplete="new-password"
          value={password}
          disabled={pending}
          aria-invalid={passwordTooShort}
          onChange={(e) => setPassword(e.target.value)}
          className="w-full rounded-xl border border-hairline bg-canvas px-4 py-2.5 text-base text-ink outline-none transition-colors placeholder:text-placeholder focus:border-ink disabled:opacity-60"
          placeholder="请输入密码"
        />
        {passwordTooShort && (
          <p role="alert" className="text-xs text-danger">
            密码至少 6 位
          </p>
        )}
      </motion.div>

      <motion.div
        className="flex flex-col gap-1.5"
        variants={fieldVariants}
        initial="hidden"
        animate="visible"
        custom={2}
      >
        <label htmlFor={confirmId} className="text-sm font-medium text-charcoal">
          确认密码
        </label>
        <input
          id={confirmId}
          type="password"
          autoComplete="new-password"
          value={confirm}
          disabled={pending}
          aria-invalid={!!confirmError}
          onChange={(e) => setConfirm(e.target.value)}
          className="w-full rounded-xl border border-hairline bg-canvas px-4 py-2.5 text-base text-ink outline-none transition-colors placeholder:text-placeholder focus:border-ink disabled:opacity-60"
          placeholder="再次输入密码"
        />
        {confirmError && (
          <p role="alert" className="text-xs text-danger">
            {confirmError}
          </p>
        )}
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
        custom={3}
        whileTap={canSubmit ? { scale: 0.98 } : undefined}
      >
        {pending ? "注册中……" : "注册"}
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
