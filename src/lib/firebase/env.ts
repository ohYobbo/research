/**
 * Firebase Web 客户端与 GCP 服务端配置读取。
 *
 * 与原先的 supabase/env.ts 对齐：支持构建期 NEXT_PUBLIC_*、服务端运行时注入
 * window.__FIREBASE_ENV__，以及本地 firebase-applet-config.json（若有），
 * 保证同一份 Docker 镜像无需在构建期写死配置即可在 Cloud Run 正常运行。
 */

export interface FirebasePublicConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  appId: string;
  storageBucket?: string;
  messagingSenderId?: string;
  firestoreDatabaseId?: string;
}

declare global {
  interface Window {
    __FIREBASE_ENV__?: Partial<FirebasePublicConfig>;
  }
}

export const DEFAULT_GCP_PROJECT_ID = "ai-research-519108";
export const DEFAULT_FIRESTORE_DATABASE_ID = "research-db";

/**
 * 服务端通过动态索引读取 process.env，避免 Next.js / Turbopack 在构建期将
 * 静态写法 `process.env.NEXT_PUBLIC_*` 内联折叠为 "" / undefined（Cloud Run
 * 纯运行时环境变量注入场景必需）。
 */
function readServerRuntimeEnv(name: string): string {
  const env: Record<string, string | undefined> = process.env;
  return env[name]?.trim() ?? "";
}

export function getGcpProjectId(): string {
  return (
    readServerRuntimeEnv("GCP_PROJECT_ID") ||
    readServerRuntimeEnv("GOOGLE_CLOUD_PROJECT") ||
    readServerRuntimeEnv("NEXT_PUBLIC_FIREBASE_PROJECT_ID") ||
    DEFAULT_GCP_PROJECT_ID
  );
}

export function getFirestoreDatabaseId(): string {
  return (
    readServerRuntimeEnv("FIRESTORE_DATABASE_ID") ||
    readServerRuntimeEnv("NEXT_PUBLIC_FIREBASE_DATABASE_ID") ||
    DEFAULT_FIRESTORE_DATABASE_ID
  );
}

export function getGcsBucketName(): string {
  return (
    readServerRuntimeEnv("GCS_DOCUMENTS_BUCKET") ||
    `${getGcpProjectId()}-documents`
  );
}

export function getServerFirebasePublicEnv(): Partial<FirebasePublicConfig> {
  const projectId =
    readServerRuntimeEnv("NEXT_PUBLIC_FIREBASE_PROJECT_ID") || getGcpProjectId();
  const apiKey = readServerRuntimeEnv("NEXT_PUBLIC_FIREBASE_API_KEY");
  const authDomain =
    readServerRuntimeEnv("NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN") ||
    (projectId ? `${projectId}.firebaseapp.com` : "");
  const appId = readServerRuntimeEnv("NEXT_PUBLIC_FIREBASE_APP_ID");
  const storageBucket =
    readServerRuntimeEnv("NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET") || undefined;
  const messagingSenderId =
    readServerRuntimeEnv("NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID") || undefined;
  const firestoreDatabaseId = getFirestoreDatabaseId();

  return {
    apiKey,
    authDomain,
    projectId,
    appId,
    ...(storageBucket ? { storageBucket } : {}),
    ...(messagingSenderId ? { messagingSenderId } : {}),
    firestoreDatabaseId,
  };
}

export function getBrowserFirebasePublicConfig(): FirebasePublicConfig {
  const injected = typeof window !== "undefined" ? window.__FIREBASE_ENV__ : undefined;
  const apiKey =
    injected?.apiKey?.trim() || process.env.NEXT_PUBLIC_FIREBASE_API_KEY?.trim() || "";
  const projectId =
    injected?.projectId?.trim() ||
    process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID?.trim() ||
    DEFAULT_GCP_PROJECT_ID;
  const authDomain =
    injected?.authDomain?.trim() ||
    process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN?.trim() ||
    `${projectId}.firebaseapp.com`;
  const appId =
    injected?.appId?.trim() || process.env.NEXT_PUBLIC_FIREBASE_APP_ID?.trim() || "";
  const storageBucket =
    injected?.storageBucket?.trim() ||
    process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET?.trim() ||
    undefined;
  const messagingSenderId =
    injected?.messagingSenderId?.trim() ||
    process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID?.trim() ||
    undefined;
  const firestoreDatabaseId =
    injected?.firestoreDatabaseId?.trim() ||
    process.env.NEXT_PUBLIC_FIREBASE_DATABASE_ID?.trim() ||
    DEFAULT_FIRESTORE_DATABASE_ID;

  if (!apiKey || !appId) {
    const err = new Error(
      "缺少 Firebase 前端配置（NEXT_PUBLIC_FIREBASE_API_KEY / NEXT_PUBLIC_FIREBASE_APP_ID）",
    ) as Error & { code?: string };
    err.code = "auth/missing-client-config";
    throw err;
  }

  return {
    apiKey,
    authDomain,
    projectId,
    appId,
    ...(storageBucket ? { storageBucket } : {}),
    ...(messagingSenderId ? { messagingSenderId } : {}),
    firestoreDatabaseId,
  };
}
