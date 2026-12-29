"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { signInWithGoogle } from "@/lib/firebase/client";
import { authErrorMessage, isPopupFallbackError } from "@/lib/auth/auth-error";
import { Spinner } from "@/components/ui/spinner";

interface GoogleSignInButtonProps {
  disabled?: boolean;
  onError?: (message: string | null) => void;
}

export function GoogleSignInButton({
  disabled = false,
  onError,
}: GoogleSignInButtonProps) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [showOpenInBrowser, setShowOpenInBrowser] = useState(false);

  async function handleGoogleSignIn() {
    if (disabled || pending) return;
    onError?.(null);
    setShowOpenInBrowser(false);
    setPending(true);
    try {
      const cred = await signInWithGoogle();
      if (!cred) return; // 127.0.0.1 -> localhost 跳转中
      router.replace("/");
      router.refresh();
    } catch (err) {
      console.error("[auth] Google 登录失败:", err);
      onError?.(authErrorMessage(err));
      if (isPopupFallbackError(err) || (typeof window !== "undefined" && window.self !== window.top)) {
        setShowOpenInBrowser(true);
      }
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        onClick={handleGoogleSignIn}
        disabled={disabled || pending}
        className="pressable flex w-full items-center justify-center gap-2.5 rounded-full border border-hairline bg-canvas px-4 py-2.5 text-sm font-medium text-ink transition-colors hover:border-ink disabled:cursor-not-allowed disabled:opacity-50"
      >
        {pending ? (
          <Spinner size={16} />
        ) : (
          <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
            <path
              fill="#4285F4"
              d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.45c-.28 1.49-1.12 2.75-2.38 3.6v2.99h3.85c2.25-2.07 3.57-5.12 3.57-8.62z"
            />
            <path
              fill="#34A853"
              d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.85-2.99c-1.07.72-2.44 1.15-4.08 1.15-3.14 0-5.8-2.12-6.75-4.97H1.27v3.08C3.24 21.29 7.31 24 12 24z"
            />
            <path
              fill="#FBBC05"
              d="M5.25 14.28A7.22 7.22 0 0 1 4.87 12c0-.79.14-1.56.38-2.28V6.64H1.27A11.98 11.98 0 0 0 0 12c0 1.94.46 3.77 1.27 5.36l3.98-3.08z"
            />
            <path
              fill="#EA4335"
              d="M12 4.75c1.76 0 3.34.61 4.59 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0 7.31 0 3.24 2.71 1.27 6.64l3.98 3.08c.95-2.85 3.61-4.97 6.75-4.97z"
            />
          </svg>
        )}
        <span>{pending ? "正在连接 Google..." : "使用 Google 账号继续"}</span>
      </button>

      {showOpenInBrowser && typeof window !== "undefined" && (
        <a
          href={window.location.href}
          target="_blank"
          rel="noopener noreferrer"
          className="text-center text-xs text-steel underline underline-offset-2 hover:text-ink"
        >
          在浏览器新窗口打开以登录
        </a>
      )}
    </div>
  );
}
