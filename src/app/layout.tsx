import type { Metadata } from "next";
import { DM_Sans } from "next/font/google";
import { ThemeProvider, ThemeScript } from "@/lib/theme/theme-provider";
import { MotionProvider } from "@/components/providers/motion-provider";
import { getServerFirebasePublicEnv } from "@/lib/firebase/env";
import "./globals.css";

export const dynamic = "force-dynamic";

const dmSans = DM_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-dm-sans",
});

export const metadata: Metadata = {
  // 相对 metadata 资源的解析基座。分享页 og:image 已自行拼绝对 URL（SITE_URL
  // 覆盖 → 请求头推导 → localhost，见 share/[id]/page.tsx），这里仅兜底其余
  // 相对路径并消除 Next 缺 metadataBase 的构建告警。
  metadataBase: new URL(process.env.SITE_URL ?? "http://localhost:3000"),
  title: "AiHead",
  description: "AiHead，深入分析助手",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const firebaseEnv = getServerFirebasePublicEnv();
  const runtimeEnvScript =
    firebaseEnv.apiKey && firebaseEnv.appId
      ? `window.__FIREBASE_ENV__=${JSON.stringify(firebaseEnv).replace(/</g, "\\u003c")};`
      : null;

  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <head>
        {runtimeEnvScript && (
          <script dangerouslySetInnerHTML={{ __html: runtimeEnvScript }} />
        )}
        <ThemeScript />
      </head>
      <body className={`${dmSans.variable} antialiased`}>
        <ThemeProvider>
          <MotionProvider>{children}</MotionProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
